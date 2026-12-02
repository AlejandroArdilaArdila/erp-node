import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Columnas del paso 1 (parámetros) de llx_integros_promociones. */
export interface ColumnasPromocion {
  description: string;
  discount_type: number;
  priority: number;
  /** 'Y-m-d H:i' (se guarda con :00). */
  date_start: string;
  date_end: string;
  applies_to: number;
  selected_suppliers: number;
  buy_quantity: number | null;
  discount_type_promotion: number | null;
  /** Texto decimal con 2 decimales como máximo. */
  discount: string;
  min_purchase_value: string | null;
  min_product_qty: number | null;
  max_product_qty: number | null;
  only_promotion: number;
  all_price_levels: number;
  price_levels: string;
  discount_not_in_min: number;
  validate_cost: number;
  discount_with_tax: number;
  receipt_message: string | null;
  applies_to_almacenes: number;
}

/** La promoción guardada, como texto (como la lee PHP), más el historial. */
export type PromocionGuardada = Record<string, string | null> & { auditoria: string | null };

@Injectable()
export class PromocionesParametrosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = (await ej.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  /** La promoción bloqueada para editarla, o null. */
  async promocion(tx: LegacyEjecutor, id: number): Promise<PromocionGuardada | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid, code, description, status, discount_type, priority, date_start, date_end,
                 applies_to, selected_suppliers, buy_quantity, discount_type_promotion, discount,
                 applies_to_almacenes, min_purchase_value, min_product_qty, max_product_qty,
                 only_promotion, all_price_levels, price_levels, discount_not_in_min,
                 validate_cost, discount_with_tax, receipt_message, auditoria
          FROM ${t('integros_promociones')} WHERE rowid = ${id} FOR UPDATE`,
    );
    if (!f) return null;
    return Object.fromEntries(
      Object.entries(f).map(([k, v]) => [k, texto(v)]),
    ) as PromocionGuardada;
  }

  /** Códigos que encajan con el patrón LIKE de la máscara (para el siguiente consecutivo). */
  async codigos(tx: LegacyEjecutor, like: string): Promise<string[]> {
    const filas = await this.filas(
      tx,
      sql`SELECT code FROM ${t('integros_promociones')} WHERE code LIKE ${like}`,
    );
    return filas.map((f) => texto(f.code) ?? '');
  }

  async crear(
    tx: LegacyEjecutor,
    c: ColumnasPromocion,
    codigo: string,
    entity: number,
    auditoria: string,
  ): Promise<number> {
    const r = await tx.execute(sql`
      INSERT INTO ${t('integros_promociones')} (description, entity, code, discount_type, priority,
        date_start, date_end, product_number, applies_to, selected_customers, selected_suppliers,
        applies_to_almacenes, purchasing_customers, product_count, applied_discounts, buy_quantity,
        discount_type_promotion, discount, min_purchase_value, min_product_qty, max_product_qty,
        only_promotion, all_price_levels, price_levels, discount_not_in_min, validate_cost,
        discount_with_tax, receipt_message, auditoria)
      VALUES (${c.description}, ${entity}, ${codigo}, ${c.discount_type}, ${String(c.priority)},
        ${`${c.date_start}:00`}, ${`${c.date_end}:00`}, 0, ${c.applies_to}, 0,
        ${c.selected_suppliers}, ${c.applies_to_almacenes}, 0, 0, 0, ${c.buy_quantity},
        ${c.discount_type_promotion}, ${c.discount}, ${c.min_purchase_value}, ${c.min_product_qty},
        ${c.max_product_qty}, ${c.only_promotion}, ${c.all_price_levels}, ${c.price_levels},
        ${c.discount_not_in_min}, ${c.validate_cost}, ${c.discount_with_tax}, ${c.receipt_message},
        ${auditoria})`);
    return (r as unknown as [{ insertId: number }])[0].insertId;
  }

  async actualizar(
    tx: LegacyEjecutor,
    id: number,
    c: Omit<ColumnasPromocion, 'applies_to_almacenes'> & {
      applies_to_almacenes?: number | undefined;
    },
    auditoria: string,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('integros_promociones')} SET description = ${c.description},
        discount_type = ${c.discount_type}, priority = ${String(c.priority)},
        date_start = ${`${c.date_start}:00`}, date_end = ${`${c.date_end}:00`},
        applies_to = ${c.applies_to}, selected_suppliers = ${c.selected_suppliers},
        buy_quantity = ${c.buy_quantity}, discount_type_promotion = ${c.discount_type_promotion},
        discount = ${c.discount}, min_purchase_value = ${c.min_purchase_value},
        min_product_qty = ${c.min_product_qty}, max_product_qty = ${c.max_product_qty},
        only_promotion = ${c.only_promotion}, all_price_levels = ${c.all_price_levels},
        price_levels = ${c.price_levels}, discount_not_in_min = ${c.discount_not_in_min},
        validate_cost = ${c.validate_cost}, discount_with_tax = ${c.discount_with_tax},
        receipt_message = ${c.receipt_message},
        ${c.applies_to_almacenes === undefined ? sql`` : sql`applies_to_almacenes = ${c.applies_to_almacenes},`}
        auditoria = ${auditoria}
      WHERE rowid = ${id}`);
  }

  /** Almacenes elegidos, ordenados por id. */
  async almacenes(ej: LegacyEjecutor, id: number): Promise<number[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT fk_entrepot FROM ${t('integros_promociones_almacenes')} WHERE fk_prom = ${id}
          ORDER BY fk_entrepot`,
    );
    return filas.map((f) => Number(f.fk_entrepot));
  }

  async reemplazarAlmacenes(tx: LegacyEjecutor, id: number, ids: number[]): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('integros_promociones_almacenes')} WHERE fk_prom = ${id}`);
    for (const fk of ids) {
      await tx.execute(
        sql`INSERT INTO ${t('integros_promociones_almacenes')} (fk_prom, fk_entrepot) VALUES (${id}, ${fk})`,
      );
    }
  }

  /**
   * Duplicar: copia a la promoción nueva sus clientes, proveedores, categorías, almacenes y
   * productos (pasos 4 y 5) con todas sus columnas, y los regalos de cada producto con su cantidad.
   * Corrige integros, que no copiaba almacenes, cantidad mínima ni pack del paso 5, tope de regalo,
   * regalo activo ni la cantidad de cada regalo.
   */
  async copiarContenido(tx: LegacyEjecutor, origen: number, nueva: number): Promise<void> {
    for (const [tabla, columna] of [
      ['integros_promociones_customers', 'fk_soc'],
      ['integros_promociones_suppliers', 'fk_soc'],
      ['integros_promociones_categories', 'fk_category'],
      ['integros_promociones_categories_suppliers', 'fk_category'],
      ['integros_promociones_almacenes', 'fk_entrepot'],
    ] as const) {
      await tx.execute(sql`
        INSERT INTO ${t(tabla)} (fk_prom, ${sql.raw(columna)})
        SELECT ${nueva}, ${sql.raw(columna)} FROM ${t(tabla)} WHERE fk_prom = ${origen} ORDER BY rowid`);
    }
    await tx.execute(sql`
      INSERT INTO ${t('integros_promociones_products')} (fk_prom, fk_product, fk_producto_regalo,
        cantidad_compra, cantidad_regalo, cantidad_maxima_regalo, regalo_activo, descuento)
      SELECT ${nueva}, fk_product, fk_producto_regalo, cantidad_compra, cantidad_regalo,
        cantidad_maxima_regalo, regalo_activo, descuento
      FROM ${t('integros_promociones_products')} WHERE fk_prom = ${origen} ORDER BY rowid`);
    await tx.execute(sql`
      INSERT INTO ${t('integros_promociones_products_regalos')} (fk_pp, fk_product, cantidad_regalo)
      SELECT nuevo.rowid, r.fk_product, r.cantidad_regalo
      FROM ${t('integros_promociones_products_regalos')} r
      JOIN ${t('integros_promociones_products')} viejo ON viejo.rowid = r.fk_pp AND viejo.fk_prom = ${origen}
      JOIN ${t('integros_promociones_products')} nuevo
        ON nuevo.fk_prom = ${nueva} AND nuevo.fk_product = viejo.fk_product
      ORDER BY r.rowid`);
    await tx.execute(sql`
      INSERT INTO ${t('integros_promociones_products_descuento')} (fk_prom, fk_product,
        tipo_descuento, descuento, cantidad_maxima, cantidad_minima, aplica_pack)
      SELECT ${nueva}, fk_product, tipo_descuento, descuento, cantidad_maxima, cantidad_minima, aplica_pack
      FROM ${t('integros_promociones_products_descuento')} WHERE fk_prom = ${origen} ORDER BY rowid`);
  }

  /** Tipo 4 sin tipo de descuento guardado: monto (3) si algún producto del paso 5 está en monto. */
  async paso5EnMonto(tx: LegacyEjecutor, id: number): Promise<boolean> {
    const filas = await this.filas(
      tx,
      sql`SELECT 1 AS si FROM ${t('integros_promociones_products_descuento')}
          WHERE fk_prom = ${id} AND tipo_descuento = 2 LIMIT 1`,
    );
    return filas.length > 0;
  }

  /** Borra los descuentos del paso 5 (conserva productos y cantidad máxima); cuántos tenían. */
  async limpiarDescuentosPaso5(tx: LegacyEjecutor, id: number): Promise<number> {
    const [f] = await this.filas(
      tx,
      sql`SELECT COUNT(*) AS n FROM ${t('integros_promociones_products_descuento')}
          WHERE fk_prom = ${id} AND descuento IS NOT NULL`,
    );
    const n = Number(f?.n ?? 0);
    if (n > 0) {
      await tx.execute(sql`
        UPDATE ${t('integros_promociones_products_descuento')}
        SET tipo_descuento = NULL, descuento = NULL WHERE fk_prom = ${id}`);
    }
    return n;
  }
}
