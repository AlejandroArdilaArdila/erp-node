import type { FilaProductoOrden, LineaPedidoOrden } from './compras-api';
import { aDecimal, decimalCorto } from './numeros-compra';

/** Fila de la grilla: la del servidor, lo escrito y números para ordenar y filtrar. */
export interface FilaPedido extends FilaProductoOrden {
  /** Lo escrito (texto como lo teclea el usuario); vacío: 0. */
  pedir: string;
  negociado: string;
  /** Lo que había al cargar (para enviar solo lo que cambió). */
  pedirInicial: string;
  negociadoInicial: string;
  /** Nombre, ref. y códigos de barras (filtro y orden de la columna Producto). */
  busqueda: string;
  rotacionN: number;
  stockN: number;
  sugeridaN: number;
  precioN: number | null;
  margenN: number | null;
  subtotalN: number;
}

export const numero = (t: string | null): number | null => {
  if (t === null || t.trim() === '') return null;
  const n = Number(aDecimal(t));
  return Number.isFinite(n) ? n : null;
};

/** Precio con que va la línea: el negociado o el de compra. */
export const precioEfectivo = (f: Pick<FilaPedido, 'negociado' | 'precioCompra'>): number | null =>
  numero(f.negociado) ?? numero(f.precioCompra);

/**
 * Margen % con el precio efectivo, igual que el servidor (margenCompra): sobre la venta
 * (rentabilidad) o sobre el costo (utilidad), venta sin IVA y costo + impuestos especiales.
 * Solo para mostrar: el servidor guarda el precio, no el margen.
 */
export function margenPedido(
  f: Pick<FilaPedido, 'negociado' | 'precioCompra' | 'ventaSinIva' | 'especiales'>,
  tipo: 'rentabilidad' | 'utilidad',
): number | null {
  const compra = precioEfectivo(f);
  const venta = numero(f.ventaSinIva) ?? 0;
  if (compra === null || compra <= 0) return null;
  const costo = compra + (numero(f.especiales) ?? 0);
  const base = tipo === 'rentabilidad' ? venta : costo;
  if (base <= 0) return null;
  return Math.round(((venta - costo) * 10000) / base) / 100;
}

/** Fila de la grilla a partir de la del servidor (lo que ya está en la orden, precargado). */
export function filaPedido(f: FilaProductoOrden, tipo: 'rentabilidad' | 'utilidad'): FilaPedido {
  const pedir = f.enOrden ? decimalCorto(f.enOrden.cantidad) : '';
  // Precio de la orden distinto del de compra: se negoció.
  const negociado =
    f.enOrden && numero(f.enOrden.precio) !== numero(f.precioCompra)
      ? decimalCorto(f.enOrden.precio)
      : '';
  return recalcular(
    {
      ...f,
      pedir,
      negociado,
      pedirInicial: pedir,
      negociadoInicial: negociado,
      busqueda: [f.nombre, f.ref, ...f.codigosBarras].join(' '),
      rotacionN: numero(f.rotacion) ?? 0,
      stockN: numero(f.stock) ?? 0,
      sugeridaN: numero(f.sugerida) ?? 0,
      precioN: null,
      margenN: null,
      subtotalN: 0,
    },
    tipo,
  );
}

/** Recalcula precio, margen y subtotal con lo escrito. */
export function recalcular(f: FilaPedido, tipo: 'rentabilidad' | 'utilidad'): FilaPedido {
  const precio = precioEfectivo(f);
  const cantidad = numero(f.pedir) ?? 0;
  return {
    ...f,
    precioN: precio,
    margenN: margenPedido(f, tipo),
    subtotalN: precio === null ? 0 : Math.round(cantidad * precio * 100) / 100,
  };
}

/**
 * Total aproximado de la orden con lo escrito (con IVA, como el Total de la ficha): subtotal de
 * cada fila con su IVA. Solo para mostrar; el servidor calcula el definitivo al guardar.
 */
export function totalConIva(filas: FilaPedido[]): number {
  const total = filas.reduce(
    (s, f) => s + (f.subtotalN > 0 ? f.subtotalN * (1 + (numero(f.iva) ?? 0) / 100) : 0),
    0,
  );
  return Math.round(total * 100) / 100;
}

/** Las filas que cambiaron, como las espera el servidor (cantidad 0: quitar de la orden). */
export function cambiosPedido(filas: FilaPedido[]): LineaPedidoOrden[] {
  return filas
    .filter((f) => {
      const cantidad = numero(f.pedir) ?? 0;
      const antes = numero(f.pedirInicial) ?? 0;
      if (cantidad === 0 && antes === 0) return false;
      return cantidad !== antes || numero(f.negociado) !== numero(f.negociadoInicial);
    })
    .map((f) => ({
      idProducto: f.id,
      cantidad: f.pedir.trim() ? aDecimal(f.pedir) : '0',
      precioNegociado: f.negociado.trim() ? aDecimal(f.negociado) : null,
    }));
}

