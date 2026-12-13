import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

/*
 * Lecturas y escrituras de consumir y producir (fase 4b) sobre llx_mrp_production. El stock lo
 * escribe MovimientosStockService.registrar (nunca aquí). Cantidades DOUBLE: se leen con CAST a
 * DECIMAL (texto) y se escriben como texto decimal ya validado.
 */

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
const entero = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : Number(v);
const id = (v: unknown): number | null => {
  const n = entero(v);
  return n !== null && n > 0 ? n : null;
};
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

async function filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
  const [r] = await ej.execute(consulta);
  return r as unknown as Fila[];
}

/** Fila de llx_mrp_production de la orden (planeada o registrada). */
export interface LineaProduccionLeida {
  id: number;
  rol: string | null;
  posicion: number;
  idProducto: number;
  cantidad: string;
  sinStock: boolean;
  idBodega: number | null;
  /** fk_mrp_production: la línea planeada de un consumo o producción. */
  idLineaPlaneada: number | null;
  idMovimiento: number | null;
  /** origin_type: 'bom', 'bomline', 'free' (agregada a mano) o null. */
  origen: string | null;
}

/** Producto con lo que hace falta para consumir o producir. */
export interface ProductoProduccionLeido {
  id: number;
  ref: string;
  nombre: string | null;
  tipo: number;
  porLotes: boolean;
  esKit: boolean;
  /** stockable_product: 0 no cuenta al cerrar automáticamente. */
  inventariable: boolean;
  /** cost_price y pmp como texto decimal (null: NULL). */
  costo: string | null;
  pmp: string | null;
  idBodegaPredeterminada: number | null;
}

export interface ExistenciaBodega {
  idProducto: number;
  idBodega: number;
  bodega: string;
  cantidad: string;
}

/** Movimiento de stock ya escrito (para revertirlo con lo que realmente movió). */
export interface MovimientoLeido {
  id: number;
  idProducto: number;
  idBodega: number;
  /** value: con signo. */
  cantidad: string;
  lote: string | null;
}

@Injectable()
export class OrdenesFabricacionProduccionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  /** Todas las filas de la orden (la fila de la orden ya debe estar bloqueada). */
  async lineas(ej: LegacyEjecutor, idOrden: number): Promise<LineaProduccionLeida[]> {
    const r = await filas(
      ej,
      sql`SELECT rowid AS id, role AS rol, position AS posicion, fk_product AS idProducto,
                 CAST(qty AS DECIMAL(24,8)) AS cantidad, disable_stock_change AS sinStock,
                 fk_warehouse AS idBodega, fk_mrp_production AS idLineaPlaneada,
                 fk_stock_movement AS idMovimiento, origin_type AS origen
          FROM ${t('mrp_production')}
          WHERE fk_mo = ${idOrden}
          ORDER BY position, rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      rol: texto(f.rol),
      posicion: Number(f.posicion ?? 0),
      idProducto: Number(f.idProducto),
      cantidad: texto(f.cantidad) ?? '0',
      sinStock: Number(f.sinStock ?? 0) !== 0,
      idBodega: id(f.idBodega),
      idLineaPlaneada: id(f.idLineaPlaneada),
      idMovimiento: id(f.idMovimiento),
      origen: texto(f.origen),
    }));
  }

  /** Productos por id (los que no existen no aparecen). */
  async productos(
    ej: LegacyEjecutor,
    ids: number[],
    entity: number,
  ): Promise<ProductoProduccionLeido[]> {
    if (ids.length === 0) return [];
    const r = await filas(
      ej,
      sql`SELECT p.rowid AS id, p.ref, p.label AS nombre, p.fk_product_type AS tipo,
                 p.tobatch AS lotes, p.fk_default_warehouse AS bodega,
                 p.stockable_product AS inventariable,
                 CAST(p.cost_price AS CHAR) AS costo, CAST(p.pmp AS CHAR) AS pmp,
                 (SELECT COUNT(*) FROM ${t('product_association')} a
                   WHERE a.fk_product_pere = p.rowid) AS hijos
          FROM ${t('product')} p
          WHERE p.rowid IN (${lista(ids)}) AND p.entity IN (0, ${entity})
          ORDER BY p.rowid`,
    );
    return r.map((f) => ({
      id: Number(f.id),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.nombre),
      tipo: Number(f.tipo ?? 0),
      porLotes: Number(f.lotes ?? 0) > 0,
      esKit: Number(f.hijos ?? 0) > 0,
      inventariable: Number(f.inventariable ?? 1) !== 0,
      costo: texto(f.costo),
      pmp: texto(f.pmp),
      idBodegaPredeterminada: id(f.bodega),
    }));
  }

  /** Existencias por bodega de los productos (solo lectura, para sugerir bodegas). */
  async existencias(ej: LegacyEjecutor, ids: number[]): Promise<ExistenciaBodega[]> {
    if (ids.length === 0) return [];
    const r = await filas(
      ej,
      sql`SELECT ps.fk_product AS idProducto, ps.fk_entrepot AS idBodega, e.ref AS bodega,
                 CAST(ps.reel AS DECIMAL(24,8)) AS cantidad
          FROM ${t('product_stock')} ps
          JOIN ${t('entrepot')} e ON e.rowid = ps.fk_entrepot
          WHERE ps.fk_product IN (${lista(ids)})
          ORDER BY ps.fk_product, ps.fk_entrepot`,
    );
    return r.map((f) => ({
      idProducto: Number(f.idProducto),
      idBodega: Number(f.idBodega),
      bodega: texto(f.bodega) ?? '',
      cantidad: texto(f.cantidad) ?? '0',
    }));
  }

  /** Movimiento de stock por id; null si ya no existe. */
  async movimiento(ej: LegacyEjecutor, idMovimiento: number): Promise<MovimientoLeido | null> {
    const [f] = await filas(
      ej,
      sql`SELECT rowid AS id, fk_product AS idProducto, fk_entrepot AS idBodega,
                 CAST(value AS DECIMAL(24,8)) AS cantidad, batch AS lote
          FROM ${t('stock_mouvement')} WHERE rowid = ${idMovimiento}`,
    );
    if (!f) return null;
    return {
      id: Number(f.id),
      idProducto: Number(f.idProducto),
      idBodega: Number(f.idBodega),
      cantidad: texto(f.cantidad) ?? '0',
      lote: texto(f.lote),
    };
  }

  /** Bodega de la entidad (para validar la de cada consumo o producción). */
  async bodegasExistentes(ej: LegacyEjecutor, ids: number[], entity: number): Promise<number[]> {
    if (ids.length === 0) return [];
    const r = await filas(
      ej,
      sql`SELECT rowid AS id FROM ${t('entrepot')}
          WHERE rowid IN (${lista(ids)}) AND entity IN (0, ${entity})`,
    );
    return r.map((f) => Number(f.id));
  }

  /** MoLine::create de un consumo o producción (role consumed / produced). */
  async insertarRegistrada(
    tx: LegacyTx,
    l: {
      idOrden: number;
      rol: 'consumed' | 'produced';
      posicion: number;
      idProducto: number;
      idBodega: number | null;
      /** Texto decimal con signo. */
      cantidad: string;
      idLineaPlaneada: number;
      idMovimiento: number | null;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('mrp_production')} (fk_mo, position, fk_product, fk_warehouse, qty,
            role, fk_mrp_production, fk_stock_movement, date_creation, fk_user_creat)
          VALUES (${l.idOrden}, ${l.posicion}, ${l.idProducto}, ${l.idBodega}, ${l.cantidad},
            ${l.rol}, ${l.idLineaPlaneada}, ${l.idMovimiento}, ${l.ahora}, ${l.idUsuario})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Borra una fila de la orden con sus campos adicionales (MoLine::delete). */
  async borrarLinea(tx: LegacyTx, idLinea: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('mrp_production_extrafields')} WHERE fk_object = ${idLinea}`,
    );
    await tx.execute(sql`DELETE FROM ${t('mrp_production')} WHERE rowid = ${idLinea}`);
  }
}
