import type { Pool } from 'mysql2/promise';
import { ConsultasPdoLegado } from './consultas-pdo.js';

function poolFalso(resultadosCall: unknown[], obtieneCandado = true, comoTexto = false) {
  const log: Array<{ sql: string; valores?: unknown }> = [];
  const conexion = {
    query: vi.fn(async (q: string | { sql: string; values?: unknown }, valores?: unknown) => {
      const sql = typeof q === 'string' ? q : q.sql;
      log.push({ sql, valores: typeof q === 'string' ? valores : q.values });
      if (sql.includes('GET_LOCK')) {
        const ok = obtieneCandado ? 1 : 0;
        return [[{ ok: comoTexto ? String(ok) : ok }], []];
      }
      if (sql.startsWith('CALL')) return [resultadosCall, []];
      return [[], []];
    }),
    release: vi.fn(() => log.push({ sql: 'release' })),
  };
  return { pool: { getConnection: vi.fn(async () => conexion) } as unknown as Pool, log };
}

describe('ConsultasPdoLegado.llamarProcedimientoConBloqueo', () => {
  it('READ COMMITTED → candado → CALL → libera; devuelve la fila del último resultado no vacío', async () => {
    const { pool, log } = poolFalso([
      [{ paso: 'intermedio' }],
      [],
      [{ reason: 'OK', response_json: '{}' }],
      { affectedRows: 0 },
    ]);
    const consultas = new ConsultasPdoLegado(pool);

    await expect(
      consultas.llamarProcedimientoConBloqueo('sp_x', [1, true, false, null, 'a'], 'venta-pos:abc'),
    ).resolves.toEqual({ reason: 'OK', response_json: '{}' });

    expect(log.map((l) => l.sql)).toEqual([
      "SET SESSION transaction_isolation = 'READ-COMMITTED'",
      "SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256), ?) AS ok",
      'CALL sp_x(?, ?, ?, ?, ?)',
      "SELECT RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256))",
      'release',
    ]);
    // Booleanos como 1/0, igual que apipos (prepareBindings de Laravel).
    expect(log[2].valores).toEqual([1, 1, 0, null, 'a']);
    expect(log[1].valores).toEqual(['venta-pos:abc', 15]);
  });

  it('sin candado → 503 sin llamar al procedimiento, y devuelve la conexión', async () => {
    const { pool, log } = poolFalso([], false);
    await expect(
      new ConsultasPdoLegado(pool).llamarProcedimientoConBloqueo('sp_x', [], 'c'),
    ).rejects.toMatchObject({ status: 503 });
    expect(log.some((l) => l.sql.startsWith('CALL'))).toBe(false);
    expect(log.at(-1)?.sql).toBe('release');
  });

  it('nombre de procedimiento inválido → error antes de conectarse', async () => {
    const { pool } = poolFalso([]);
    await expect(
      new ConsultasPdoLegado(pool).llamarProcedimientoConBloqueo('sp_x; DROP TABLE y', [], 'c'),
    ).rejects.toThrow('Nombre de procedimiento inválido');
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  it('GET_LOCK como texto "1" también cuenta como candado obtenido', async () => {
    const { pool } = poolFalso([[{ reason: 'OK' }]], true, true);
    await expect(
      new ConsultasPdoLegado(pool).llamarProcedimientoConBloqueo('sp_x', [], 'c'),
    ).resolves.toEqual({ reason: 'OK' });
  });
});
