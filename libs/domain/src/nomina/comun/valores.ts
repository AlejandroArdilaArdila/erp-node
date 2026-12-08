import { formatearFechaHora } from '@erp/shared';

/**
 * Valor de una columna como texto, como lo entrega mysqli a PHP (null se queda null). Los DOUBLE
 * llegan de mysql2 como número: se pasan a texto sin pasar por cuentas.
 */
export function texto(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean')
    return String(typeof v === 'boolean' ? Number(v) : v);
  if (v instanceof Date) return formatearFechaHora(v);
  if (Buffer.isBuffer(v)) return v.toString('utf8');
  return JSON.stringify(v);
}

/** Entero de una columna (0 si no hay). */
export const entero = (v: unknown): number => Math.trunc(Number(v ?? 0)) || 0;

/** Entero de una columna que admite NULL (también '' de un extrafield vacío). */
export const enteroONulo = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : entero(v);
