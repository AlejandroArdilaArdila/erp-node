import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import { drizzle } from 'drizzle-orm/mysql2';
import { LiquidacionDetalleRepositorio } from './liquidacion-detalle.repositorio.js';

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
  return { db, consultas, repo: new LiquidacionDetalleRepositorio() };
}

describe('LiquidacionDetalleRepositorio', () => {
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
