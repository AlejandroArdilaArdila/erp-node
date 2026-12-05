import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** De quién se trata: clientes (paso 2) o proveedores (paso 3). */
export type CualTerceros = 'clientes' | 'proveedores';

const TABLA_TERCEROS: Record<CualTerceros, string> = {
  clientes: 'integros_promociones_customers',
  proveedores: 'integros_promociones_suppliers',
};
const TABLA_CATEGORIAS: Record<CualTerceros, string> = {
  clientes: 'integros_promociones_categories',
  proveedores: 'integros_promociones_categories_suppliers',
};
/**
 * Quién puede elegirse: clientes (client 1, 2 o 3: cliente, potencial o ambos) y proveedores. Corrige
 * integros, que listaba solo client 1 o 2 y dejaba por fuera a los que son cliente y potencial (3).
 */
const ES: Record<CualTerceros, SQL> = {
  clientes: sql.raw('s.client IN (1, 2, 3)'),
  proveedores: sql.raw('s.fournisseur = 1'),
};
/** Tipo de categoría de Dolibarr: 2 clientes, 1 proveedores. */
const TIPO_CATEGORIA: Record<CualTerceros, number> = { clientes: 2, proveedores: 1 };

export interface TerceroPromocion {
  id: number;
  nombre: string;
  documento: string | null;
  ciudad: string | null;
  elegido: boolean;
}

export interface CategoriaPromocion {
  id: number;
  nombre: string;
  elegida: boolean;
}

/** Fila de llx_integros_promociones_terceros_audit: [tipo, elemento, acción, detalle]. */
export type AuditoriaTercero = [string, number | null, string, string | null];

/** Texto de búsqueda para LIKE (los comodines del usuario son literales). */
const like = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Clientes, proveedores y sus categorías de una promoción (pasos 2 y 3 de integros), con la
 * auditoría de terceros (llx_integros_promociones_terceros_audit).
 */
@Injectable()
export class PromocionesTercerosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = (await ej.execute(consulta)) as unknown as [Fila[]];
    return r;
  }

  /** La promoción, bloqueada (`FOR UPDATE`) dentro de la transacción. */
  async promocion(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<{ status: number; tipo: number; clientes: number; proveedores: number } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT status, discount_type, applies_to, selected_suppliers
          FROM ${t('integros_promociones')} WHERE rowid = ${id} FOR UPDATE`,
    );
    return f
      ? {
          status: n(f.status),
          tipo: n(f.discount_type),
          clientes: n(f.applies_to),
          proveedores: n(f.selected_suppliers),
        }
      : null;
  }

  private filtro(textoBuscado: string | null): SQL {
    if (!textoBuscado) return sql`1 = 1`;
    const c = `%${like(textoBuscado)}%`;
    const e = `${like(textoBuscado)}%`;
    return sql`(s.nom LIKE ${c} OR s.siren LIKE ${e} OR s.code_client LIKE ${e} OR s.code_fournisseur LIKE ${e})`;
  }

  /** Terceros que se pueden elegir y que coinciden con la búsqueda, con si ya están elegidos. */
  async buscar(
    id: number,
    cual: CualTerceros,
    textoBuscado: string | null,
    soloElegidos: boolean,
    limite: number,
  ): Promise<{ terceros: TerceroPromocion[]; total: number }> {
    const tabla = t(TABLA_TERCEROS[cual]);
    const where = sql`${ES[cual]} AND ${this.filtro(textoBuscado)}
      ${soloElegidos ? sql`AND x.rowid IS NOT NULL` : sql``}`;
    const desde = sql`${t('societe')} s
      LEFT JOIN (SELECT MIN(rowid) AS rowid, fk_soc FROM ${tabla} WHERE fk_prom = ${id} GROUP BY fk_soc) x
        ON x.fk_soc = s.rowid`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total FROM ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT s.rowid, s.nom, s.siren, s.town, x.rowid IS NOT NULL AS elegido FROM ${desde}
            WHERE ${where} ORDER BY elegido DESC, s.nom, s.rowid LIMIT ${limite}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      terceros: filas.map((f) => ({
        id: n(f.rowid),
        nombre: texto(f.nom) ?? '',
        documento: texto(f.siren),
        ciudad: texto(f.town),
        elegido: n(f.elegido) === 1,
      })),
    };
  }

  /** De los ids, los que existen y se pueden elegir. */
  async validos(ej: LegacyEjecutor, cual: CualTerceros, ids: number[]): Promise<number[]> {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT s.rowid FROM ${t('societe')} s WHERE s.rowid IN (${lista(ids)}) AND ${ES[cual]}`,
    );
    return filas.map((f) => n(f.rowid));
  }

  /** Todos los que coinciden con la búsqueda (agregar o quitar "todos los de la búsqueda"). */
  async coincidentes(
    ej: LegacyEjecutor,
    cual: CualTerceros,
    textoBuscado: string | null,
  ): Promise<number[]> {
    const filas = await this.filas(
      ej,
      sql`SELECT s.rowid FROM ${t('societe')} s WHERE ${ES[cual]} AND ${this.filtro(textoBuscado)}
          ORDER BY s.rowid`,
    );
    return filas.map((f) => n(f.rowid));
  }

  async elegidos(ej: LegacyEjecutor, id: number, cual: CualTerceros): Promise<Set<number>> {
    const filas = await this.filas(
      ej,
      sql`SELECT DISTINCT fk_soc FROM ${t(TABLA_TERCEROS[cual])} WHERE fk_prom = ${id}`,
    );
    return new Set(filas.map((f) => n(f.fk_soc)));
  }

  async agregar(tx: LegacyEjecutor, id: number, cual: CualTerceros, ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 500) {
      const lote = ids.slice(i, i + 500);
      await tx.execute(
        sql`INSERT INTO ${t(TABLA_TERCEROS[cual])} (fk_prom, fk_soc)
            VALUES ${sql.join(
              lote.map((x) => sql`(${id}, ${x})`),
              sql`, `,
            )}`,
      );
    }
  }

  async quitar(tx: LegacyEjecutor, id: number, cual: CualTerceros, ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 500) {
      await tx.execute(
        sql`DELETE FROM ${t(TABLA_TERCEROS[cual])}
            WHERE fk_prom = ${id} AND fk_soc IN (${lista(ids.slice(i, i + 500))})`,
      );
    }
  }

  /**
   * Productos del paso 4 que dependen solo de estos proveedores: tienen precio de alguno de ellos
   * y de ningún otro proveedor que siga elegido en la promoción.
   */
  async productosSoloDe(
    tx: LegacyEjecutor,
    id: number,
    proveedores: number[],
    quedan: number[],
  ): Promise<number[]> {
    if (proveedores.length === 0) return [];
    const filas = await this.filas(
      tx,
      sql`SELECT DISTINCT pp.fk_product FROM ${t('integros_promociones_products')} pp
          WHERE pp.fk_prom = ${id}
            AND EXISTS (SELECT 1 FROM ${t('product_fournisseur_price')} a
                        WHERE a.fk_product = pp.fk_product AND a.fk_soc IN (${lista(proveedores)}))
            ${
              quedan.length > 0
                ? sql`AND NOT EXISTS (SELECT 1 FROM ${t('product_fournisseur_price')} b
                        WHERE b.fk_product = pp.fk_product AND b.fk_soc IN (${lista(quedan)}))`
                : sql``
            }
          ORDER BY pp.fk_product`,
    );
    return filas.map((f) => n(f.fk_product));
  }

  // ── Categorías ──────────────────────────────────────────────────────────────────────────

  /** Categorías de clientes o de proveedores, con si están elegidas. */
  async categorias(id: number, cual: CualTerceros): Promise<CategoriaPromocion[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT c.rowid, c.label,
                 EXISTS (SELECT 1 FROM ${t(TABLA_CATEGORIAS[cual])} x
                         WHERE x.fk_prom = ${id} AND x.fk_category = c.rowid) AS elegida
          FROM ${t('categorie')} c WHERE c.type = ${TIPO_CATEGORIA[cual]}
          ORDER BY c.label, c.rowid`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.label) ?? '',
      elegida: n(f.elegida) === 1,
    }));
  }

  async categoriasValidas(ej: LegacyEjecutor, cual: CualTerceros, ids: number[]) {
    if (ids.length === 0) return [];
    const filas = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('categorie')} WHERE rowid IN (${lista(ids)}) AND type = ${TIPO_CATEGORIA[cual]}`,
    );
    return filas.map((f) => n(f.rowid));
  }

  async categoriasElegidas(ej: LegacyEjecutor, id: number, cual: CualTerceros) {
    const filas = await this.filas(
      ej,
      sql`SELECT DISTINCT fk_category FROM ${t(TABLA_CATEGORIAS[cual])} WHERE fk_prom = ${id}`,
    );
    return new Set(filas.map((f) => n(f.fk_category)));
  }

  async agregarCategorias(tx: LegacyEjecutor, id: number, cual: CualTerceros, ids: number[]) {
    if (ids.length === 0) return;
    await tx.execute(
      sql`INSERT INTO ${t(TABLA_CATEGORIAS[cual])} (fk_prom, fk_category)
          VALUES ${sql.join(
            ids.map((x) => sql`(${id}, ${x})`),
            sql`, `,
          )}`,
    );
  }

  async quitarCategorias(tx: LegacyEjecutor, id: number, cual: CualTerceros, ids: number[]) {
    if (ids.length === 0) return;
    await tx.execute(
      sql`DELETE FROM ${t(TABLA_CATEGORIAS[cual])} WHERE fk_prom = ${id} AND fk_category IN (${lista(ids)})`,
    );
  }

  /** registrarAuditoriaTerceros de integros (tipo y acción recortados a sus columnas). */
  async auditar(
    tx: LegacyEjecutor,
    id: number,
    idUsuario: number,
    ahora: string,
    filas: AuditoriaTercero[],
  ): Promise<void> {
    const q = (v: string | null, largo = 250) =>
      v === null || v === '' ? null : [...v].slice(0, largo).join('');
    for (let i = 0; i < filas.length; i += 200) {
      const lote = filas.slice(i, i + 200);
      await tx.execute(sql`
        INSERT INTO ${t('integros_promociones_terceros_audit')}
          (fk_prom, tipo, fk_elemento, accion, detalle, fk_user, datec)
        VALUES ${sql.join(
          lote.map(
            ([tipo, elemento, accion, detalle]) =>
              sql`(${id}, ${q(tipo, 30)}, ${elemento || null}, ${q(accion, 20)}, ${q(detalle)}, ${idUsuario || null}, ${ahora})`,
          ),
          sql`, `,
        )}`);
    }
  }
}
