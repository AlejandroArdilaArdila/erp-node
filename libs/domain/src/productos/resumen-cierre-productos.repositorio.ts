import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (n: string) => sql.raw(`${PREFIJO_LEGADO}${n}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown) =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;

/** Lecturas de productos y categorías para los resúmenes del cierre de caja. */
@Injectable()
export class ResumenCierreProductosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Productos marcados «Resumen cierre caja» (extrafield resumen_cierre_caja = 1): id → nombre. */
  async marcados(): Promise<Map<number, string>> {
    const [filas] = await this.db.execute(sql`
      SELECT p.rowid, p.label FROM ${t('product')} p
        JOIN ${t('product_extrafields')} pe ON pe.fk_object = p.rowid
       WHERE pe.resumen_cierre_caja = 1
       ORDER BY p.rowid`);
    return new Map((filas as unknown as Fila[]).map((o) => [Number(o.rowid), texto(o.label)]));
  }

  /** Árbol de categorías de producto (type = 0): id → nombre y padre. */
  async categorias(): Promise<Map<number, { nombre: string; padre: number }>> {
    const [filas] = await this.db.execute(sql`
      SELECT rowid, label, fk_parent FROM ${t('categorie')} WHERE type = 0 ORDER BY rowid`);
    return new Map(
      (filas as unknown as Fila[]).map((o) => [
        Number(o.rowid),
        { nombre: texto(o.label), padre: Number(o.fk_parent ?? 0) },
      ]),
    );
  }

  /** Categorías de cada producto, por producto y categoría. */
  async categoriasDe(productos: number[]): Promise<Array<{ producto: number; categoria: number }>> {
    if (productos.length === 0) return [];
    const [filas] = await this.db.execute(sql`
      SELECT fk_product, fk_categorie FROM ${t('categorie_product')}
       WHERE fk_product IN (${sql.join(
         productos.map((p) => sql`${p}`),
         sql`, `,
       )})
       ORDER BY fk_product, fk_categorie`);
    return (filas as unknown as Fila[]).map((o) => ({
      producto: Number(o.fk_product),
      categoria: Number(o.fk_categorie),
    }));
  }
}
