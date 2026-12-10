import { Injectable } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import { MovimientosStockRepositorio } from './movimientos-stock.repositorio.js';

const numero = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);
const entero = (v: unknown) => Math.trunc(numero(v));

export interface MovimientoStock {
  idUsuario: number;
  idAlmacen: number;
  idProducto: number;
  /** > 0 entrada, < 0 salida. */
  cantidad: number;
  /** Costo unitario sin IVA. */
  precio: number;
  etiqueta: string;
  /** inventorycode del movimiento (null: sin código, como la devolución de una recepción). */
  codigo: string | null;
  /** 'YYYY-MM-DD HH:mm:ss' local. */
  fecha: string;
  /** Documento que lo origina (fk_origin / origintype). Sin él: 0 y ''. */
  origen?: { tipo: string; id: number };
  /**
   * Causa de integros (extrafield tipo_causa). Por defecto 'correccion' (toma física); null: no se
   * escribe, el movimiento toma la causa de su documento.
   */
  causa?: string | null;
  /**
   * type_mouvement de Dolibarr. Por defecto el de una corrección (0 entrada, 1 salida); la
   * recepción de una orden de compra usa 3 (MouvementStock::reception) y su reverso 2 (livraison).
   */
  tipo?: 0 | 1 | 2 | 3;
  /** Columna batch: NULL por defecto; MouvementStock::reception/livraison sin lote escriben ''. */
  lote?: string | null;
  /**
   * Decimales del PMP (price2num 'MU' de _create, MAIN_MAX_DECIMALS_UNIT). Sin él no se redondea,
   * como hasta ahora en correcciones y traslados.
   */
  decimalesPmp?: number;
}

/**
 * Movimiento de corrección de stock, como Product::correct_stock() +
 * MouvementStock::_create() de Dolibarr (para productos sin lote): inserta el
 * movimiento, suma la existencia de la bodega, recalcula el PMP (solo en
 * entradas con precio > 0) y product.stock, y borra la existencia si quedó
 * en 0. Debe llamarse dentro de una transacción; bloquea primero el producto y
 * después sus existencias (siempre en ese orden, para evitar deadlocks).
 */
@Injectable()
export class MovimientosStockService {
  constructor(private readonly repositorio: MovimientosStockRepositorio) {}

  /** true si el documento (p. ej. 'order_supplier', id) ya movió stock. */
  async tieneMovimientos(tx: LegacyTx, tipo: string, id: number): Promise<boolean> {
    return (await this.repositorio.deOrigen(tx, tipo, id)) > 0;
  }

  /**
   * Neto movido con un código propio (inventorycode, p. ej. DOTE-12 de la dotación de nómina):
   * cantidad por producto y bodega, en texto decimal; solo los distintos de 0.
   */
  async netoPorCodigo(
    tx: LegacyTx,
    codigo: string,
  ): Promise<Array<{ idProducto: number; idAlmacen: number; neto: string }>> {
    const r = await this.repositorio.netoPorCodigo(tx, codigo);
    return r.map((f) => ({
      idProducto: entero(f.fk_product),
      idAlmacen: entero(f.fk_entrepot),
      neto: typeof f.neto === 'string' ? f.neto : typeof f.neto === 'number' ? String(f.neto) : '0',
    }));
  }

  /** true si ya hay movimientos con ese código (inventorycode). */
  hayConCodigo(tx: LegacyTx, codigo: string): Promise<boolean> {
    return this.repositorio.hayConCodigo(tx, codigo);
  }

  /** Producto bloqueado (PMP, costo, si va por lotes), o null si no existe. */
  async bloquearProducto(tx: LegacyTx, idProducto: number) {
    const p = await this.repositorio.productoBloqueado(tx, idProducto);
    return p
      ? { pmp: numero(p.pmp), costo: numero(p.cost_price), porLotes: entero(p.tobatch) > 0 }
      : null;
  }

  /** Existencia de la bodega (bloqueando las del producto); 0 si no hay fila. */
  async existencia(tx: LegacyTx, idProducto: number, idAlmacen: number): Promise<number> {
    const filas = await this.repositorio.existenciasBloqueadas(tx, idProducto);
    return numero(filas.find((f) => entero(f.fk_entrepot) === idAlmacen)?.reel ?? 0);
  }

  /** Registra el movimiento (el producto ya debe estar bloqueado). Devuelve su rowid. */
  async registrar(tx: LegacyTx, m: MovimientoStock): Promise<number> {
    const producto = await this.repositorio.productoBloqueado(tx, m.idProducto);
    const existencias = await this.repositorio.existenciasBloqueadas(tx, m.idProducto);
    const sentido = m.tipo ?? (m.cantidad > 0 ? 0 : 1);
    const id = await this.repositorio.insertarMovimiento(tx, {
      fecha: m.fecha,
      idProducto: m.idProducto,
      idAlmacen: m.idAlmacen,
      cantidad: m.cantidad,
      sentido,
      idUsuario: m.idUsuario,
      etiqueta: m.etiqueta,
      codigo: m.codigo,
      precio: m.precio,
      origen: m.origen ?? { tipo: '', id: 0 },
      lote: m.lote ?? null,
    });
    // load_stock('novirtual') de Dolibarr: la cantidad es la suma real de las bodegas.
    const cantidadAnterior = existencias.reduce((s, e) => s + numero(e.reel), 0);
    const pmp = numero(producto?.pmp);
    let nuevoPmp = pmp;
    // _create de Dolibarr: el PMP se recalcula en las entradas (tipo 0 o 3) con precio.
    if ((sentido === 0 || sentido === 3) && m.cantidad > 0 && m.precio > 0) {
      const base = cantidadAnterior >= 0 ? cantidadAnterior : 0;
      nuevoPmp =
        pmp > 0 && base + m.cantidad !== 0
          ? (base * pmp + m.cantidad * m.precio) / (base + m.cantidad)
          : m.precio;
    }
    if (m.decimalesPmp !== undefined && nuevoPmp !== pmp) {
      const f = 10 ** m.decimalesPmp;
      nuevoPmp = Math.sign(nuevoPmp) * (Math.round(Math.abs(nuevoPmp) * f) / f);
    }
    const fila = existencias.find((e) => entero(e.fk_entrepot) === m.idAlmacen);
    if (fila) await this.repositorio.sumarExistencia(tx, entero(fila.rowid), m.cantidad);
    else await this.repositorio.crearExistencia(tx, m.idProducto, m.idAlmacen, m.cantidad);
    await this.repositorio.cerrarMovimiento(
      tx,
      m.idProducto,
      m.idAlmacen,
      nuevoPmp,
      id,
      m.causa === undefined ? 'correccion' : m.causa,
    );
    // El trigger STOCK_MOVEMENT de integrosecommerce no corre: la tienda se entera por la cola.
    await this.repositorio.marcarStockTienda(tx, m.idProducto);
    return id;
  }
}
