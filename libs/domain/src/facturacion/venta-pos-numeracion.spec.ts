import { describe, expect, it } from 'vitest';
import type { SesionLegado } from '@erp/database';
import {
  avanzarConNumeroLocal,
  configNumeracion,
  type ConfigNumeracion,
  tomarConsecutivo,
} from './venta-pos-numeracion.js';

/** Base falsa: contador por prefijo, refs existentes y la resolución activa. */
function base(o: {
  contador?: number | null;
  existentes?: string[];
  resolucion?: Record<string, unknown> | null;
  choqueAlAsignar?: string;
}) {
  let contador = o.contador ?? null;
  const existentes = new Set(o.existentes ?? []);
  const sentencias: string[] = [];
  const s: SesionLegado = {
    filas: (sql, v = []) => {
      if (sql.includes('CAST(? AS SIGNED) AS tipo')) {
        return Promise.resolve([{ tipo: Number(v[0]), nc: 0, cualquiera: 1, id: null }]);
      }
      if (sql.includes('FROM llx_facturacione_config')) {
        return Promise.resolve(
          o.resolucion === null
            ? []
            : [
                o.resolucion ?? {
                  prefijo: 'MBOY',
                  de: 100001,
                  a: 200000,
                  vencida: 0,
                  hasta: '2027-11-30',
                },
              ],
        );
      }
      if (sql.includes('FROM llx_erp_consecutivos')) {
        return Promise.resolve(contador === null ? [] : [{ ultimo: String(contador) }]);
      }
      if (sql.includes('ORDER BY CAST(SUBSTRING')) {
        const nums = [...existentes].map((r) => Number(r.slice(4)));
        return Promise.resolve(nums.length ? [{ ultimo: Math.max(...nums) }] : []);
      }
      if (sql.includes('FROM llx_facture WHERE ref = ?')) {
        return Promise.resolve(existentes.has(String(v[0])) ? [{ x: 1 }] : []);
      }
      return Promise.resolve([]);
    },
    ejecutar: (sql, v = []) => {
      sentencias.push(sql.replace(/\s+/g, ' ').trim().slice(0, 40));
      if (sql.startsWith('INSERT INTO llx_erp_consecutivos'))
        contador = Math.max(contador ?? 0, Number(v[1]));
      if (sql.startsWith('UPDATE llx_erp_consecutivos SET ultimo = ?')) contador = Number(v[0]);
      if (sql.startsWith('UPDATE llx_facture SET ref')) {
        if (o.choqueAlAsignar === v[0]) {
          o.choqueAlAsignar = undefined;
          existentes.add(String(v[0]));
          return Promise.reject(Object.assign(new Error('Duplicate entry'), { errno: 1062 }));
        }
        existentes.add(String(v[0]));
      }
      return Promise.resolve({ insertId: 0, filasAfectadas: 1 });
    },
    llamar: () => Promise.resolve([]),
    iniciar: () => Promise.resolve(),
    confirmar: () => Promise.resolve(),
    deshacer: () => Promise.resolve(),
    bloquear: () => Promise.resolve(),
    soltar: () => Promise.resolve(),
  };
  return { s, sentencias, contador: () => contador };
}

const MBOY: ConfigNumeracion = { prefijo: 'MBOY', de: 100001, a: 200000 };

describe('tomarConsecutivo (H1: contador siempre creciente)', () => {
  it('sin fila: arranca en el mayor número emitido y NO rellena huecos', async () => {
    const b = base({ existentes: ['MBOY100001', 'MBOY100005'] });
    await expect(tomarConsecutivo(b.s, MBOY, 7)).resolves.toEqual({
      ok: true,
      ref: 'MBOY100006',
      numero: 100006,
    });
    expect(b.contador()).toBe(100006);
  });

  it('sin facturas: empieza en el inicio de la resolución', async () => {
    const b = base({});
    await expect(tomarConsecutivo(b.s, MBOY, 7)).resolves.toMatchObject({ ref: 'MBOY100001' });
  });

  it('si otro sistema ya tomó el siguiente, alcanza su mayor número', async () => {
    const b = base({ contador: 100010, existentes: ['MBOY100011', 'MBOY100012', 'MBOY100013'] });
    await expect(tomarConsecutivo(b.s, MBOY, 7)).resolves.toMatchObject({ ref: 'MBOY100014' });
  });

  it('choque al asignar (1062): toma el siguiente', async () => {
    const b = base({ contador: 100010, choqueAlAsignar: 'MBOY100011' });
    await expect(tomarConsecutivo(b.s, MBOY, 7)).resolves.toMatchObject({ ref: 'MBOY100012' });
  });

  it('rechaza al pasar el tope de la resolución, sin tocar la factura ni el contador', async () => {
    const b = base({ contador: 200000 });
    await expect(tomarConsecutivo(b.s, MBOY, 7)).resolves.toEqual({
      ok: false,
      mensaje: 'Se agotó el rango de numeración de la resolución MBOY (hasta 200000).',
    });
    expect(b.contador()).toBe(200000);
    expect(b.sentencias.some((x) => x.startsWith('UPDATE llx_facture'))).toBe(false);
  });
});

describe('configNumeracion', () => {
  it('sin resolución activa: el mismo mensaje del procedimiento', async () => {
    const b = base({ resolucion: null });
    await expect(configNumeracion(b.s, 2, 0, 5)).resolves.toEqual({
      ok: false,
      mensaje: 'No hay configuracion de numeracion activa (estado=1) para el tipo solicitado',
    });
  });

  it('tipo inválido', async () => {
    await expect(configNumeracion(base({}).s, 9, 0, null)).resolves.toEqual({
      ok: false,
      mensaje: 'Tipo de numeracion invalido',
    });
  });

  it('resolución vencida: se rechaza', async () => {
    const b = base({
      resolucion: { prefijo: 'MBOY', de: 1, a: 10, vencida: 1, hasta: '2026-01-31' },
    });
    await expect(configNumeracion(b.s, 1, 0, null)).resolves.toEqual({
      ok: false,
      mensaje: 'La resolución de numeración MBOY venció el 2026-01-31.',
    });
  });

  it('rango agotado según el contador: se rechaza antes de crear la factura', async () => {
    const b = base({
      contador: 10,
      resolucion: { prefijo: 'MBOY', de: 1, a: 10, vencida: 0, hasta: null },
    });
    await expect(configNumeracion(b.s, 1, 0, null)).resolves.toMatchObject({ ok: false });
  });

  it('vigente: devuelve prefijo, inicio y tope', async () => {
    await expect(configNumeracion(base({}).s, 1, 0, null)).resolves.toEqual({
      ok: true,
      cfg: MBOY,
    });
  });
});

describe('avanzarConNumeroLocal', () => {
  it('adelanta el contador con el número que asignó el servidor local', async () => {
    const b = base({});
    await avanzarConNumeroLocal(b.s, 'MBOY100500');
    expect(b.sentencias).toEqual(['UPDATE llx_erp_consecutivos SET ultimo =']);
    await avanzarConNumeroLocal(base({}).s, null);
  });
});
