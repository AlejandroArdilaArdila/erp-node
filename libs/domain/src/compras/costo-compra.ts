/**
 * Cálculos de costo de una factura de proveedor al validarla: los del trigger BILL_SUPPLIER_VALIDATE
 * de integros (core/triggers/interface_99_modIntegros_IntegrosTriggers.class.php), de
 * libsIntegros/php/costo_compra.lib.php y de ProductFournisseur::update_buyprice de Dolibarr.
 *
 * Imitan la aritmética de PHP (float) porque lo que guardan son columnas `double` que integros llena
 * con esos mismos floats; el comparador exige el mismo valor.
 */
import { phpRound } from '@erp/shared';

/** Línea de la factura con lo que usan los cálculos de costo. */
export interface LineaCosto {
  id: number;
  idProducto: number | null;
  /** product_type: 0 producto, 1 servicio. */
  tipo: number;
  cantidad: number;
  /** pu_ht (subprice). */
  precio: number;
  /** multicurrency_subprice. */
  precioMoneda: number;
  descuento: number;
  /** IVA de la línea (tva): el obsequio "con IVA" lo trae distinto de cero. */
  iva: number;
  esRegalo: boolean;
  fleteLinea: number;
  /** tipo_descuento = 1: descuento por monto fijo (monto_descuento) por unidad. */
  descuentoFijo: number;
}

/** Obsequio: 100 % de descuento o marcado como regalo. No es un precio de compra. */
export const esObsequio = (l: LineaCosto): boolean => l.descuento >= 100 || l.esRegalo;

/** Producto (no servicio) con id. */
export const esProducto = (l: LineaCosto): l is LineaCosto & { idProducto: number } =>
  (l.idProducto ?? 0) > 0 && l.tipo === 0;

/**
 * integrosProrrateoObsequiosCompra (solo el factor): por producto con líneas pagadas y obsequio
 * del mismo producto, pagadas ÷ (pagadas + obsequio). Sin entrada: factor 1.
 */
export function factoresObsequio(lineas: LineaCosto[]): Map<number, number> {
  const porProducto = new Map<number, { pagadas: number; obsequio: number }>();
  for (const l of lineas) {
    if (!esProducto(l)) continue;
    const qty = Math.abs(l.cantidad);
    if (qty <= 0) continue;
    const p = porProducto.get(l.idProducto) ?? { pagadas: 0, obsequio: 0 };
    if (esObsequio(l)) p.obsequio += qty;
    else p.pagadas += qty;
    porProducto.set(l.idProducto, p);
  }
  const r = new Map<number, number>();
  for (const [id, p] of porProducto) {
    if (p.pagadas > 0 && p.obsequio > 0) r.set(id, p.pagadas / (p.pagadas + p.obsequio));
  }
  return r;
}

/** Costo unitario para comparar con la compra anterior: precio con descuento % + flete por unidad. */
export function costoUnitarioCompra(
  precio: number,
  descuento: number,
  flete: number,
  qty: number,
): number {
  let costo = precio * (1 - descuento / 100);
  if (qty > 0) costo += flete / qty;
  return costo;
}

/** El costo varió frente a la compra anterior (o no la hay): se compara redondeado a pesos. */
export const costoVario = (actual: number, anterior: number | null): boolean =>
  anterior === null || phpRound(actual) !== phpRound(anterior);

/**
 * Descuento de la línea como %: el descuento por monto fijo deja remise_percent en 0 y se pasa a su
 * % equivalente sobre el precio unitario (ya prorrateado por el obsequio).
 */
export function descuentoPorcentaje(l: LineaCosto, factor: number, precioBase: number): number {
  const fijo = l.descuentoFijo * factor;
  if (fijo > 0 && Math.abs(precioBase) > 0) {
    return Math.min(100, phpRound((fijo / Math.abs(precioBase)) * 100, 6));
  }
  return l.descuento;
}

/** price2num($x, 'MU') con MAIN_MAX_DECIMALS_UNIT por defecto (5). */
export const redondearUnitario = (x: number): number => phpRound(x, 5);

/** Precio (total) y precio unitario que update_buyprice guarda en product_fournisseur_price. */
export function precioCompra(total: number, qty: number): { precio: number; unitario: number } {
  const precio = redondearUnitario(total);
  const cantidad = phpRound(qty, 5);
  return { precio, unitario: redondearUnitario(precio / cantidad) };
}

/** Margen de la propuesta de precio del módulo Precios (PRECIOS_TIPO_MARGEN). */
export function margenPrecios(venta: number, compra: number, tipo: string): number {
  if (!(venta > 0 && compra > 0)) return 0;
  const m =
    tipo === 'rentabilidad' ? ((venta - compra) / venta) * 100 : ((venta - compra) / compra) * 100;
  return phpRound(m, 2);
}
