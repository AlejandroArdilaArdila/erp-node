import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

/** Asociación de una categoría del ERP con una de la tienda (llx_integrosecommerce_category). */
export interface AsociacionCategoriaTienda {
  idCategoria: number;
  categoria: string;
  subcategoria: string;
  /** Sugerida por nombre ("Asociar por nombre"). */
  auto: boolean;
}

/** Tabla de asociaciones de categorías de la tienda en línea (admin/categorias.php). */
@Injectable()
export class CategoriasTiendaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async asociaciones(ej: LegacyEjecutor | null): Promise<AsociacionCategoriaTienda[]> {
    const [r] = await (ej ?? this.db).execute(
      sql`SELECT fk_categorie, store_categoria, store_subcategoria, auto
          FROM ${t('integrosecommerce_category')} ORDER BY fk_categorie`,
    );
    return (r as unknown as Array<Record<string, unknown>>).map((f) => ({
      idCategoria: Number(f.fk_categorie),
      categoria: typeof f.store_categoria === 'string' ? f.store_categoria : '',
      subcategoria: typeof f.store_subcategoria === 'string' ? f.store_subcategoria : '',
      auto: Number(f.auto) === 1,
    }));
  }

  /** saveCategoryMap: sin categoría borra la asociación; si no, la crea o la reemplaza. */
  async guardar(
    tx: LegacyEjecutor,
    a: { idCategoria: number; categoria: string; subcategoria: string; auto: boolean },
  ): Promise<void> {
    if (a.categoria === '') {
      await tx.execute(
        sql`DELETE FROM ${t('integrosecommerce_category')} WHERE fk_categorie = ${a.idCategoria}`,
      );
      return;
    }
    await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_category')}
            (fk_categorie, store_categoria, store_subcategoria, auto)
          VALUES (${a.idCategoria}, ${a.categoria}, ${a.subcategoria === '' ? null : a.subcategoria},
                  ${a.auto ? 1 : 0})
          ON DUPLICATE KEY UPDATE store_categoria = VALUES(store_categoria),
            store_subcategoria = VALUES(store_subcategoria), auto = VALUES(auto)`,
    );
  }

  /**
   * "Volver a enviar los productos de las categorías que cambien": deja pendientes los datos de
   * los productos de esas categorías (integrosecommerce_mark_product 'data'). A diferencia del ERP
   * actual, solo los que van a la tienda (extrafield ecommerce = 1) o que ya se enviaron. Lee el
   * vínculo producto-categoría (llx_categorie_product) solo para eso. Devuelve cuántos marcó.
   */
  async marcarDatosDeCategorias(tx: LegacyEjecutor, categorias: number[]): Promise<number> {
    const ids = [...new Set(categorias)].filter((x) => Number.isInteger(x) && x > 0);
    if (ids.length === 0) return 0;
    const lista = sql.raw(ids.sort((a, b) => a - b).join(', '));
    const productos = sql`SELECT DISTINCT p.rowid, p.ref
        FROM ${t('categorie_product')} cp
        JOIN ${t('product')} p ON p.rowid = cp.fk_product
        LEFT JOIN ${t('product_extrafields')} pe ON pe.fk_object = p.rowid
       WHERE cp.fk_categorie IN (${lista})
         AND (pe.ecommerce = 1 OR EXISTS (
               SELECT 1 FROM ${t('integrosecommerce_product')} ip
                WHERE ip.fk_product = p.rowid AND ip.external_id IS NOT NULL
                  AND ip.external_id <> ''))`;
    const [c] = await tx.execute(sql`SELECT COUNT(*) AS n FROM (${productos}) x`);
    const total = Number((c as unknown as Array<{ n: unknown }>)[0]?.n ?? 0);
    if (total === 0) return 0;
    // Filas en orden de id (ADR 0004).
    await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_product')}
            (fk_product, ref, data_pending, date_data, price_pending, image_pending, stock_pending,
             attempts, no_sync)
          SELECT x.rowid, x.ref, 1, UTC_TIMESTAMP(), 0, 0, 0, 0, 0
            FROM (${productos}) x ORDER BY x.rowid
          ON DUPLICATE KEY UPDATE data_pending = 1, date_data = UTC_TIMESTAMP(),
            error_type = NULL, attempts = 0`,
    );
    return total;
  }
}
