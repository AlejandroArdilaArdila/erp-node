import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Lo que se necesita para validar, cambiar de estado, eliminar y avisar a los POS. */
export interface PromocionEstado {
  id: number;
  codigo: string;
  descripcion: string | null;
  /** 1 en edición, 2 activa, 3 suspendida, 4 expirada (guardado). */
  status: number;
  /** discount_type: 1 descuento, 2 cantidad, 3 compra X lleva Y, 4 compra X lleva Y con descuento. */
  tipo: number;
  /** discount_type_promotion: 1 porcentaje, 2 en especie, 3 monto fijo, 4 monto variable. */
  tipoDescuento: number;
  /** Textos decimales. */
  descuento: string;
  cantidadCompra: number;
  prioridad: number;
  aplicaA: number;
  clientes: number;
  proveedores: number;
  soloPromocion: boolean;
  valorMinimoCompra: string;
  cantidadMinimaProductos: number;
  validarCosto: boolean;
  descuentoConIva: boolean;
  /** 'Y-m-d H:i:s' como está guardado (hora local). */
  inicio: string | null;
  fin: string | null;
  auditoria: string | null;
}

/** Producto con su nombre para los mensajes ("REF — Nombre"). */
export interface ProductoNombrado {
  ref: string;
  nombre: string;
}

/** Producto del paso 4 para revisar descuentos y costos (revisarDescuentosPromo de integros). */
export interface ProductoRevision extends ProductoNombrado {
  /** Textos decimales: precio sin IVA, IVA, descuento propio y costo sin IVA. */
  precio: string;
  iva: string;
  descuento: string | null;
  costo: string;
}

export interface ProductoRegalo extends ProductoNombrado {
  cantidadCompra: number;
  cantidadRegalo: number;
  regalos: number;
}

/** Producto del paso 4 para el aviso PromocionCambiada (integrospos_wss_productos_promocion). */
export interface ProductoParaPos {
  idProducto: number;
  ref: string;
  /** Textos decimales. */
  precioConIva: string;
  iva: string;
  descuento: string | null;
}

/** Tablas hijas de una promoción (columna fk_prom). Los regalos cuelgan de cada producto (fk_pp). */
const TABLAS_HIJAS = [
  'integros_promociones_categories',
  'integros_promociones_customers',
  'integros_promociones_categories_suppliers',
  'integros_promociones_suppliers',
  'integros_promociones_almacenes',
  'integros_promociones_products_descuento',
];

/** Costo como integros: último precio de proveedor, si no costo, si no PMP (sin IVA). */
const COSTO = sql`COALESCE(
  NULLIF((SELECT pfpc.unitprice FROM ${t('product_fournisseur_price')} pfpc
          WHERE pfpc.fk_product = p.rowid ORDER BY pfpc.tms DESC LIMIT 1), 0),
  NULLIF(p.cost_price, 0), NULLIF(p.pmp, 0), 0)`;

/**
 * Lanzar, suspender y eliminar promociones (updateStatus, delete-prom y sus validaciones en
 * custom/integros/class/api_promociones.class.php).
 */
@Injectable()
export class PromocionesEstadoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Con `bloquear`, la fila queda bloqueada hasta el fin de la transacción. */
  async promocion(
    ej: LegacyEjecutor,
    id: number,
    bloquear = false,
  ): Promise<PromocionEstado | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, code, description, status, discount_type, discount_type_promotion, discount,
                 buy_quantity, priority, applies_to, selected_customers, selected_suppliers,
                 only_promotion, min_purchase_value, min_product_qty, validate_cost, discount_with_tax,
                 DATE_FORMAT(date_start, '%Y-%m-%d %H:%i:%s') AS inicio,
                 DATE_FORMAT(date_end, '%Y-%m-%d %H:%i:%s') AS fin, auditoria
          FROM ${t('integros_promociones')} WHERE rowid = ${id}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      codigo: texto(f.code) ?? '',
      descripcion: texto(f.description),
      status: n(f.status),
      tipo: n(f.discount_type),
      tipoDescuento: n(f.discount_type_promotion),
      descuento: texto(f.discount) ?? '0',
      cantidadCompra: n(f.buy_quantity),
      prioridad: n(f.priority),
      aplicaA: n(f.applies_to),
      clientes: n(f.selected_customers),
      proveedores: n(f.selected_suppliers),
      soloPromocion: n(f.only_promotion) === 1,
      valorMinimoCompra: texto(f.min_purchase_value) ?? '0',
      cantidadMinimaProductos: n(f.min_product_qty),
      validarCosto: n(f.validate_cost) === 1,
      // integros toma NULL como "con IVA" (discount_with_tax ?? 1).
      descuentoConIva: f.discount_with_tax === null || n(f.discount_with_tax) === 1,
      inicio: texto(f.inicio),
      fin: texto(f.fin),
      auditoria: texto(f.auditoria),
    };
  }

  /** ¿La tabla hija tiene alguna fila de la promoción? */
  async tiene(ej: LegacyEjecutor, tabla: string, id: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS si FROM ${t(tabla)} WHERE fk_prom = ${id} LIMIT 1`,
    );
    return !!f;
  }

  /**
   * Productos del paso 4 que ya están en otra promoción activa con fechas que se cruzan
   * (conflictosPaso4Activas). El paso 4 de una "compra X lleva Y con descuento" no choca.
   */
  async crucesPaso4(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<{ productos: string[]; idOtra: number }> {
    return this.cruces(
      ej,
      sql`SELECT p.ref, p.label, GROUP_CONCAT(DISTINCT p2.code ORDER BY p2.code SEPARATOR ', ') AS promos,
                 MIN(p2.rowid) AS id_otra
          FROM ${t('integros_promociones_products')} pp
          INNER JOIN ${t('integros_promociones')} p1 ON p1.rowid = pp.fk_prom
          INNER JOIN ${t('product')} p ON p.rowid = pp.fk_product
          INNER JOIN ${t('integros_promociones_products')} pp2 ON pp2.fk_product = pp.fk_product AND pp2.fk_prom != pp.fk_prom
          INNER JOIN ${t('integros_promociones')} p2 ON p2.rowid = pp2.fk_prom
          WHERE pp.fk_prom = ${id} AND p2.status = 2 AND p1.discount_type != 4 AND p2.discount_type != 4
            AND p1.date_start <= p2.date_end AND p1.date_end >= p2.date_start
          GROUP BY p.rowid, p.ref, p.label
          ORDER BY p.ref`,
    );
  }

  /** Productos con descuento (paso 5) en otra promoción activa con fechas que se cruzan. */
  async crucesPaso5(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<{ productos: string[]; idOtra: number }> {
    return this.cruces(
      ej,
      sql`SELECT p.ref, p.label, GROUP_CONCAT(DISTINCT p2.code ORDER BY p2.code SEPARATOR ', ') AS promos,
                 MIN(p2.rowid) AS id_otra
          FROM ${t('integros_promociones_products_descuento')} pd
          INNER JOIN ${t('integros_promociones')} p1 ON p1.rowid = pd.fk_prom
          INNER JOIN ${t('product')} p ON p.rowid = pd.fk_product
          INNER JOIN (
              SELECT pp4.fk_prom, pp4.fk_product FROM ${t('integros_promociones_products')} pp4
              INNER JOIN ${t('integros_promociones')} px ON px.rowid = pp4.fk_prom
              WHERE px.discount_type != 4
              UNION
              SELECT fk_prom, fk_product FROM ${t('integros_promociones_products_descuento')}
            ) otros ON otros.fk_product = pd.fk_product AND otros.fk_prom != pd.fk_prom
          INNER JOIN ${t('integros_promociones')} p2 ON p2.rowid = otros.fk_prom
          WHERE pd.fk_prom = ${id} AND p2.status = 2
            AND p1.date_start <= p2.date_end AND p1.date_end >= p2.date_start
          GROUP BY p.rowid, p.ref, p.label
          ORDER BY p.ref`,
    );
  }

  private async cruces(ej: LegacyEjecutor, consulta: SQL) {
    const filas = await this.filas(ej, consulta);
    return {
      productos: filas.map(
        (f) => `${texto(f.ref) ?? ''} — ${texto(f.label) ?? ''} (${texto(f.promos) ?? ''})`,
      ),
      idOtra: filas[0] ? n(filas[0].id_otra) : 0,
    };
  }

  /** Código y vigencia de una promoción (para explicar el cruce de fechas). */
  async vigencia(ej: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT code, DATE_FORMAT(date_start, '%Y-%m-%d %H:%i:%s') AS inicio,
                 DATE_FORMAT(date_end, '%Y-%m-%d %H:%i:%s') AS fin
          FROM ${t('integros_promociones')} WHERE rowid = ${id}`,
    );
    return f ? { codigo: texto(f.code) ?? '', inicio: texto(f.inicio), fin: texto(f.fin) } : null;
  }

  /** Paso 4 con precio, IVA, descuento propio y costo. */
  async productosPaso4(ej: LegacyEjecutor, id: number): Promise<ProductoRevision[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT p.ref, p.label, p.price, p.tva_tx, pp.descuento, ${COSTO} AS costo
          FROM ${t('integros_promociones_products')} pp
          INNER JOIN ${t('product')} p ON p.rowid = pp.fk_product
          WHERE pp.fk_prom = ${id}
          ORDER BY p.label`,
    );
    return filas.map((f) => ({
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      precio: texto(f.price) ?? '0',
      iva: texto(f.tva_tx) ?? '0',
      descuento: texto(f.descuento),
      costo: texto(f.costo) ?? '0',
    }));
  }

  /** Paso 4 con cantidades y regalos (compra X lleva Y y en especie). */
  async regalosPaso4(ej: LegacyEjecutor, id: number): Promise<ProductoRegalo[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT p.ref, p.label, pp.cantidad_compra, pp.cantidad_regalo,
                 (SELECT COUNT(*) FROM ${t('integros_promociones_products_regalos')} r WHERE r.fk_pp = pp.rowid) AS regalos
          FROM ${t('integros_promociones_products')} pp
          LEFT JOIN ${t('product')} p ON p.rowid = pp.fk_product
          WHERE pp.fk_prom = ${id}
          ORDER BY p.label`,
    );
    return filas.map((f) => ({
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      cantidadCompra: n(f.cantidad_compra),
      cantidadRegalo: n(f.cantidad_regalo),
      regalos: n(f.regalos),
    }));
  }

  /** Paso 5 sin descuento (sinDescuentoPaso5). */
  async paso5SinDescuento(ej: LegacyEjecutor, id: number): Promise<string[]> {
    return this.nombres(
      ej,
      sql`SELECT p.ref, p.label FROM ${t('integros_promociones_products_descuento')} pd
          INNER JOIN ${t('product')} p ON p.rowid = pd.fk_product
          WHERE pd.fk_prom = ${id} AND (pd.descuento IS NULL OR pd.descuento <= 0) ORDER BY p.ref`,
    );
  }

  /** Paso 5 con pack y sin cantidad mínima mayor a 1 (packSinMinimoPaso5). */
  async paso5PackSinMinimo(ej: LegacyEjecutor, id: number): Promise<string[]> {
    return this.nombres(
      ej,
      sql`SELECT p.ref, p.label FROM ${t('integros_promociones_products_descuento')} pd
          INNER JOIN ${t('product')} p ON p.rowid = pd.fk_product
          WHERE pd.fk_prom = ${id} AND pd.aplica_pack = 1
            AND (pd.cantidad_minima IS NULL OR pd.cantidad_minima <= 1)
          ORDER BY p.ref`,
    );
  }

  /** Productos que están en el paso 4 y también con descuento en el paso 5. */
  async enPaso4YPaso5(ej: LegacyEjecutor, id: number): Promise<string[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT p.label FROM ${t('integros_promociones_products_descuento')} pd
          INNER JOIN ${t('integros_promociones_products')} pp ON pp.fk_prom = pd.fk_prom AND pp.fk_product = pd.fk_product
          INNER JOIN ${t('product')} p ON p.rowid = pd.fk_product
          WHERE pd.fk_prom = ${id}`,
    );
    return filas.map((f) => texto(f.label) ?? '');
  }

  private async nombres(ej: LegacyEjecutor, consulta: SQL): Promise<string[]> {
    const filas = await this.filas(ej, consulta);
    return filas.map((f) => `${texto(f.ref) ?? ''} — ${texto(f.label) ?? ''}`);
  }

  /** Cambia el estado y guarda el historial (auditoria, JSON) en la misma sentencia. */
  async cambiarEstado(
    ej: LegacyEjecutor,
    id: number,
    status: number,
    auditoria: string,
  ): Promise<void> {
    await ej.execute(sql`
      UPDATE ${t('integros_promociones')} SET status = ${status}, auditoria = ${auditoria} WHERE rowid = ${id}`);
  }

  /**
   * deletePromotion: tablas hijas y la promoción. Corrige integros: también borra los regalos de
   * cada producto y los almacenes (integros los dejaba huérfanos). El historial de productos y
   * terceros (`*_audit`) se conserva.
   */
  async eliminar(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`
      DELETE r FROM ${t('integros_promociones_products_regalos')} r
      INNER JOIN ${t('integros_promociones_products')} pp ON pp.rowid = r.fk_pp
      WHERE pp.fk_prom = ${id}`);
    for (const tabla of TABLAS_HIJAS) {
      await ej.execute(sql`DELETE FROM ${t(tabla)} WHERE fk_prom = ${id}`);
    }
    await ej.execute(sql`DELETE FROM ${t('integros_promociones_products')} WHERE fk_prom = ${id}`);
    await ej.execute(sql`DELETE FROM ${t('integros_promociones')} WHERE rowid = ${id}`);
  }

  /** Productos del paso 4 para el aviso, hasta `limite` (y el total). */
  async productosParaPos(
    id: number,
    limite: number,
  ): Promise<{ productos: ProductoParaPos[]; total: number }> {
    const [conteo, filas] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT COUNT(*) AS n FROM ${t('integros_promociones_products')} WHERE fk_prom = ${id}`,
      ),
      this.filas(
        this.db,
        sql`SELECT p.rowid, p.ref, p.price_ttc, p.tva_tx, pp.descuento
            FROM ${t('integros_promociones_products')} pp
            INNER JOIN ${t('product')} p ON p.rowid = pp.fk_product
            WHERE pp.fk_prom = ${id} ORDER BY p.ref LIMIT ${limite}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.n),
      productos: filas.map((f) => ({
        idProducto: n(f.rowid),
        ref: texto(f.ref) ?? '',
        precioConIva: texto(f.price_ttc) ?? '0',
        iva: texto(f.tva_tx) ?? '0',
        descuento: texto(f.descuento),
      })),
    };
  }
}
