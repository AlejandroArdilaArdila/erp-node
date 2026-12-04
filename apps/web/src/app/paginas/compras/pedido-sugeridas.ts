import type { OrdenesSugeridasEntrada } from './compras-sugeridas-api';
import { aDecimal, decimalValido } from './numeros-compra';

/** Cantidad elegida para un producto en un almacén (0: la fila no es de un almacén). */
export interface LineaElegida {
  idProducto: number;
  idAlmacen: number;
  ref: string;
  producto: string | null;
  idProveedor: number | null;
  proveedor: string | null;
  cantidad: string;
}

export const claveLinea = (idProducto: number, idAlmacen: number): string =>
  `${idProducto}-${idAlmacen}`;

/** Cantidades sin decimales de más ("12.00" → "12"), para prellenar con la sugerencia. */
export const cantidadInicial = (n: number): string =>
  n > 0 ? String(Math.round(n * 100) / 100) : '';

/**
 * Lo elegido, como lo espera POST /api/web/compras/sugeridas/ordenes: una orden por almacén
 * (en el orden en que aparecen), cantidades > 0 y el precio negociado del producto si lo tiene.
 */
export function ordenesDelPedido(
  idProveedor: number,
  periodo: OrdenesSugeridasEntrada['periodo'],
  lineas: Iterable<LineaElegida>,
  negociados: ReadonlyMap<number, string>,
): OrdenesSugeridasEntrada {
  const porAlmacen = new Map<number, OrdenesSugeridasEntrada['ordenes'][number]>();
  for (const l of lineas) {
    if (!decimalValido(l.cantidad, { positivo: true })) continue;
    let orden = porAlmacen.get(l.idAlmacen);
    if (!orden) {
      orden = { idAlmacen: l.idAlmacen > 0 ? l.idAlmacen : null, lineas: [] };
      porAlmacen.set(l.idAlmacen, orden);
    }
    const negociado = negociados.get(l.idProducto)?.trim() ?? '';
    orden.lineas.push({
      idProducto: l.idProducto,
      cantidad: aDecimal(l.cantidad),
      precioNegociado: negociado === '' ? null : aDecimal(negociado),
    });
  }
  return { idProveedor, periodo, ordenes: [...porAlmacen.values()] };
}

/** Proveedor común de lo elegido (para proponerlo), o null si hay varios o ninguno. */
export function proveedorComun(
  lineas: Iterable<LineaElegida>,
): { id: number; nombre: string } | null {
  let comun: { id: number; nombre: string } | null = null;
  for (const l of lineas) {
    if (l.idProveedor === null) return null;
    if (comun && comun.id !== l.idProveedor) return null;
    comun ??= { id: l.idProveedor, nombre: l.proveedor ?? `#${l.idProveedor}` };
  }
  return comun;
}

/** Cuántos proveedores distintos tienen asignados los productos elegidos. */
export function proveedoresDistintos(lineas: Iterable<LineaElegida>): number {
  return new Set([...lineas].map((l) => l.idProveedor ?? 0)).size;
}
