import { sql } from 'drizzle-orm';
import type { Pool } from 'mysql2/promise';
import type { LegacyDb } from '../legacy/legacy-db.js';
import { TransaccionesLegado } from './transacciones-legado.service.js';

/** Conexión falsa de mysql2 que registra cada sentencia en orden. */
function conexionFalsa(obtieneCandado = true, comoTexto = false) {
  const log: string[] = [];
  const responder = async (q: string | { sql: string }) => {
    const texto = (typeof q === 'string' ? q : q.sql).toLowerCase();
    log.push(texto);
    if (texto.includes('get_lock')) {
      const ok = obtieneCandado ? 1 : 0;
      return [[{ ok: comoTexto ? String(ok) : ok }], []];
    }
    return [[], []];
  };
  const conexion = {
    query: responder,
    execute: responder,
    release: vi.fn(() => log.push('release')),
  };
  const pool = { getConnection: vi.fn(async () => conexion) } as unknown as Pool;
  return { log, pool, conexion };
}

describe('TransaccionesLegado.ejecutarConBloqueo', () => {
  it('candado → transacción → commit → libera el candado → devuelve la conexión', async () => {
    const { log, pool } = conexionFalsa();
    const transacciones = new TransaccionesLegado({} as LegacyDb, pool);

    const resultado = await transacciones.ejecutarConBloqueo('apertura-caja:5', async (tx) => {
      await tx.execute(sql`select 1`);
      return 'ok';
    });

    expect(resultado).toBe('ok');
    expect(log).toEqual([
      "select get_lock(sha2(concat(database(), ':', ?), 256), ?) as ok",
      'set transaction isolation level read committed',
      'begin',
      'select 1',
      'commit',
      "select release_lock(sha2(concat(database(), ':', ?), 256))",
      'release',
    ]);
  });

  it('si el trabajo falla: rollback, libera el candado y la conexión', async () => {
    const { log, pool } = conexionFalsa();
    const transacciones = new TransaccionesLegado({} as LegacyDb, pool);

    await expect(
      transacciones.ejecutarConBloqueo('x', async () => {
        throw new Error('falla');
      }),
    ).rejects.toThrow('falla');

    expect(log.some((l) => l.includes('rollback'))).toBe(true);
    expect(log.some((l) => l.includes('release_lock'))).toBe(true);
    expect(log.at(-1)).toBe('release');
  });

  it('sin candado → 503 sin abrir la transacción', async () => {
    const { log, pool } = conexionFalsa(false);
    const transacciones = new TransaccionesLegado({} as LegacyDb, pool);
    const trabajo = vi.fn();

    await expect(transacciones.ejecutarConBloqueo('x', trabajo)).rejects.toMatchObject({
      status: 503,
    });
    expect(trabajo).not.toHaveBeenCalled();
    expect(log.some((l) => l.includes('begin'))).toBe(false);
    expect(log.at(-1)).toBe('release');
  });

  it('conBloqueo: candado sin transacción (para procedimientos con la suya)', async () => {
    const { log, pool } = conexionFalsa();
    const transacciones = new TransaccionesLegado({} as LegacyDb, pool);

    await transacciones.conBloqueo('documentos-caja-pos', async (db) => {
      await db.execute(sql`CALL sp_x()`);
    });

    expect(log).toEqual([
      "select get_lock(sha2(concat(database(), ':', ?), 256), ?) as ok",
      'call sp_x()',
      "select release_lock(sha2(concat(database(), ':', ?), 256))",
      'release',
    ]);
  });

  it('GET_LOCK llega como texto "1" (BIGINT con bigNumberStrings, como en la base real)', async () => {
    const { pool } = conexionFalsa(true, true);
    const transacciones = new TransaccionesLegado({} as LegacyDb, pool);
    await expect(transacciones.ejecutarConBloqueo('x', async () => 'ok')).resolves.toBe('ok');
    await expect(transacciones.conBloqueo('x', async () => 'ok')).resolves.toBe('ok');

    const sinCandado = conexionFalsa(false, true);
    await expect(
      new TransaccionesLegado({} as LegacyDb, sinCandado.pool).ejecutarConBloqueo(
        'x',
        async () => 'ok',
      ),
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe('TransaccionesLegado.ejecutarConBloqueos', () => {
  it('toma los candados en el orden dado, abre la transacción y los libera al revés', async () => {
    const { log, pool, conexion } = conexionFalsa();
    const nombres: string[] = [];
    const ejecutar = conexion.execute;
    conexion.execute = async (q: string | { sql: string; values?: unknown[] }, v?: unknown) => {
      const valores = Array.isArray(v) ? v : typeof q === 'string' ? [] : (q.values ?? []);
      if (typeof valores[0] === 'string') nombres.push(valores[0]);
      return ejecutar(q);
    };
    conexion.query = conexion.execute;
    const transacciones = new TransaccionesLegado({} as LegacyDb, pool);

    await expect(transacciones.ejecutarConBloqueos(['a', 'b'], async () => 'ok')).resolves.toBe(
      'ok',
    );

    expect(log.filter((l) => l.includes('get_lock') || l.includes('release_lock'))).toHaveLength(4);
    expect(log.indexOf('begin')).toBeGreaterThan(1);
    expect(log.at(-1)).toBe('release');
    expect(nombres).toEqual(['a', 'b', 'b', 'a']);
  });

  it('si el segundo candado no se obtiene: 503, libera el primero y no abre la transacción', async () => {
    const log: string[] = [];
    let n = 0;
    const responder = async (q: string | { sql: string }) => {
      const texto = (typeof q === 'string' ? q : q.sql).toLowerCase();
      log.push(texto);
      if (texto.includes('get_lock')) return [[{ ok: n++ === 0 ? 1 : 0 }], []];
      return [[], []];
    };
    const conexion = { query: responder, execute: responder, release: vi.fn() };
    const pool = { getConnection: vi.fn(async () => conexion) } as unknown as Pool;
    const trabajo = vi.fn();

    await expect(
      new TransaccionesLegado({} as LegacyDb, pool).ejecutarConBloqueos(['a', 'b'], trabajo),
    ).rejects.toMatchObject({ status: 503 });
    expect(trabajo).not.toHaveBeenCalled();
    expect(log.filter((l) => l.includes('release_lock'))).toHaveLength(1);
    expect(log.some((l) => l.includes('begin'))).toBe(false);
  });
});
