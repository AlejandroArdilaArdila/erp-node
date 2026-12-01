/**
 * Cálculos de la pestaña Precios para mostrar mientras se escribe (el servidor calcula y redondea
 * el valor que se guarda). Mismas fórmulas del editor de precios de integros (editorPrecioVenta.js
 * y preciosRedondearTTCMargen).
 */
export type TipoMargen = 'utilidad' | 'rentabilidad';

/** Al entero más cercano o, con margen de redondeo, solo si queda a esa distancia o menos. */
export function redondearPrecio(precio: number, margen: number | null): number {
  const entero = Math.sign(precio) * Math.round(Math.abs(precio));
  if (margen !== null && margen > 0) return Math.abs(precio - entero) <= margen ? entero : precio;
  return entero;
}

/**
 * Precio con IVA desde el precio de compra y el margen: utilidad = compra × (1 + m);
 * rentabilidad = compra / (1 − m). null si no se puede (sin compra o rentabilidad ≥ 100 %).
 */
export function precioDesdeMargen(
  compra: number,
  margen: number,
  tipo: TipoMargen,
  iva: number,
): number | null {
  if (!(compra > 0)) return null;
  const sinIva =
    tipo === 'rentabilidad'
      ? margen >= 100
        ? null
        : compra / (1 - margen / 100)
      : compra * (1 + margen / 100);
  return sinIva === null ? null : sinIva * (1 + iva / 100);
}

/** Margen % real de un precio con IVA sobre el precio de compra (misma fórmula del tipo). */
export function margenDesdePrecio(
  precioConIva: number,
  compra: number,
  tipo: TipoMargen,
  iva: number,
): number | null {
  if (!(compra > 0) || !(precioConIva > 0)) return null;
  const sinIva = precioConIva / (1 + iva / 100);
  return tipo === 'rentabilidad'
    ? ((sinIva - compra) / sinIva) * 100
    : ((sinIva - compra) / compra) * 100;
}
