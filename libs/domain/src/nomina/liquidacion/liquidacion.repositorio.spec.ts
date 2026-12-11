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
});
