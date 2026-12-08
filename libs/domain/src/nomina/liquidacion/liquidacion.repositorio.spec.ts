import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { LiquidacionRepositorio } from './liquidacion.repositorio.js';

/** Cliente mysql2 falso: guarda el SQL y responde siempre las filas dadas. */
function crearDb(respuesta: unknown = []) {
  const consultas: Array<{ sql: string; params: unknown }> = [];
  const responder = async (q: { sql: string } | string, params: unknown) => {
    consultas.push({ sql: (typeof q === 'string' ? q : q.sql).replace(/\s+/g, ' '), params });
    return [respuesta, []];
  };
  const db = drizzle({
    client: { query: responder, execute: responder } as never,
    schema,
    mode: 'default',
  }) as unknown as LegacyDb;
  return { db, consultas, repo: new LiquidacionRepositorio(db, new BaseNominaRepositorio(db)) };
}

describe('LiquidacionRepositorio', () => {
  it('borrar la fila de un empleado: solo las tablas de detalle que existen', async () => {
    const { db, consultas, repo } = crearDb({ affectedRows: 1 });
    await repo.eliminarFilaEmpleado(
      db,
      50,
      new Set(['devengos_nomina', 'retenciones', 'horas_extras']),
    );
    expect(consultas.map((c) => c.sql)).toEqual([
      'DELETE FROM llx_devengos_nomina WHERE fk_nomina = ?',
      'DELETE FROM llx_retenciones WHERE fk_liquidacion = ?',
      'DELETE FROM llx_horas_extras WHERE fk_nomina_liquidador = ?',
      'DELETE FROM llx_nomina_liquidador WHERE rowid = ?',
    ]);
    expect(consultas.every((c) => (c.params as unknown[])[0] === 50)).toBe(true);
  });

  it('foto del historial: no consulta tablas que no existen', async () => {
    const { db, consultas, repo } = crearDb([
      { total_neto: '10.00', fecha: '2026-12-05', horas: '1.5' },
    ]);
    const d = await repo.datosSnapshot(db, 9, new Set(['nomina_liquidacion_horas_dia']));
    expect(consultas).toHaveLength(2);
    expect(consultas[1]?.sql).toContain(
      'FROM llx_nomina_liquidacion_horas_dia WHERE fk_nomina = ?',
    );
    expect(d.fila).toMatchObject({ total_neto: '10.00' });
    expect(d.devengos).toBeNull();
    expect(d.horasDia).toEqual([{ fecha: '2026-12-05', tipo: '', horas: '1.5' }]);
  });

  it('la liquidación del período, por centro de costo y bloqueada', async () => {
    const { consultas, repo, db } = crearDb([{ rowid: 12 }]);
    expect(await repo.liquidacionDelPeriodo(db, '2026-12-01', '2026-12-15', 0)).toBe(12);
    expect(consultas[0]?.sql).toContain('(fk_centro_costo IS NULL OR fk_centro_costo = 0)');
    expect(consultas[0]?.sql).toContain('FOR UPDATE');
    await repo.liquidacionDelPeriodo(db, '2026-12-01', '2026-12-15', 4);
    expect(consultas[1]?.sql).toContain('fk_centro_costo = ?');
    expect(consultas[1]?.params).toEqual(['2026-12-01', '2026-12-15', 4]);
  });

  it('inserta varias filas con valores parametrizados', async () => {
    const { db, consultas, repo } = crearDb({ insertId: 0 });
    await repo.insertarListaRetencion(
      db,
      'retenciones_rentas_exentas',
      { ahora: '2026-12-08 10:00:00', idAutor: 7, idNomina: 101, idUsuario: 3 },
      [
        { idConcepto: '4', valor: '1000' },
        { idConcepto: '5', valor: '2.5' },
      ],
    );
    expect(consultas[0]?.sql).toBe(
      'INSERT INTO llx_retenciones_rentas_exentas (tms, fk_user_creat, fk_object, fk_nomina, fk_user, value) VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)',
    );
    expect(consultas[0]?.params).toEqual([
      '2026-12-08 10:00:00',
      7,
      4,
      101,
      3,
      '1000',
      '2026-12-08 10:00:00',
      7,
      5,
      101,
      3,
      '2.5',
    ]);
    await repo.insertarConceptos(db, { idAutor: 7, idNomina: 101, idUsuario: 3 }, []);
    expect(consultas).toHaveLength(1);
  });

  it('base de cotización: devengado del mes del empleado, sin filas eliminadas', async () => {
    const { db, consultas, repo } = crearDb([{ total: '2000000.00' }]);
    expect(await repo.devengadoDelMes(db, 3, '2026-12-01', '2026-12-31')).toBe('2000000.00');
    expect(consultas[0]?.sql).toContain(
      'WHERE fk_user = ? AND status IN (1, 2) AND (periodo_inicio BETWEEN ? AND ? OR periodo_fin BETWEEN ? AND ?)',
    );
  });
});
