import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type {
  AsociacionTienda,
  ControlProductoTienda,
  PadresCategorias,
  ProductoEnvio,
} from './envio-tienda.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Resultado de un producto para la cola (saveProductResult del ERP clásico). */
export interface ResultadoProducto {
  /** creado, actualizado, retirado, omitido, error o la acción que devuelva la tienda. */
  accion: string;
  error?: string;
  tipoError?: 'datos' | 'red';
  nota?: string | null;
  idTienda?: number | null;
  huella?: string | null;
  externalId?: string;
}

/**
 * Lecturas y escrituras del motor de envío de productos a la tienda (EcommerceSync del módulo
 * integrosecommerce). Las fechas de la cola son UTC, como las guarda el ERP clásico.
 *
 * Cada escritura es una sentencia sobre la fila del producto (no hace falta transacción): la
 * tarea las repite sin daño si se corta a la mitad.
 */
@Injectable()
export class EnvioTiendaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Hora UTC de la base (marca el inicio de una carga, para no perder cambios posteriores). */
  async ahoraUtc(): Promise<string> {
    const [f] = await this.filas(
      sql`SELECT DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-%d %H:%i:%s') AS u`,
    );
    return s(f?.u);
  }

  /**
   * Productos pendientes que se pueden enviar ahora (pendingProductIds): los errores de datos
   * esperan un cambio; los de red se reintentan a los 2, 4, 8… minutos (máximo 2 horas).
   */
  async pendientes(limite: number, excluir: number[]): Promise<number[]> {
    const filas = await this.filas(
      sql`SELECT fk_product FROM ${t('integrosecommerce_product')}
           WHERE no_sync = 0
             AND (data_pending = 1 OR price_pending = 1 OR image_pending = 1 OR stock_pending = 1)
             AND (error_type IS NULL OR (error_type = 'red' AND (date_error IS NULL
                  OR date_error < DATE_SUB(UTC_TIMESTAMP(),
                       INTERVAL LEAST(POW(2, LEAST(attempts, 7)), 120) MINUTE))))
             ${excluir.length > 0 ? sql`AND fk_product NOT IN (${lista(excluir)})` : sql``}
           ORDER BY rowid LIMIT ${limite}`,
    );
    return filas.map((f) => n(f.fk_product));
  }

  /** Datos de los productos en bloque (loadProducts). Los que no existen no vienen. */
  async productos(ids: number[], bodegas: number[]): Promise<Map<number, ProductoEnvio>> {
    const out = new Map<number, ProductoEnvio>();
    if (ids.length === 0) return out;
    const [base, cats, codigos, stock, control] = await Promise.all([
      this.filas(
        sql`SELECT p.rowid, p.ref, p.label, p.description, p.price_ttc, p.tva_tx, p.tosell,
                   p.stock, p.barcode, ef.ecommerce, ef.codigo_barras
              FROM ${t('product')} p
              LEFT JOIN ${t('product_extrafields')} ef ON ef.fk_object = p.rowid
             WHERE p.rowid IN (${lista(ids)})`,
      ),
      this.filas(
        sql`SELECT fk_product, fk_categorie FROM ${t('categorie_product')}
             WHERE fk_product IN (${lista(ids)})`,
      ),
      this.filas(
        sql`SELECT fk_product, barcode FROM ${t('product_barcode')}
             WHERE fk_product IN (${lista(ids)}) ORDER BY rowid`,
      ),
      bodegas.length > 0
        ? this.filas(
            sql`SELECT fk_product, SUM(reel) AS s FROM ${t('product_stock')}
                 WHERE fk_product IN (${lista(ids)}) AND fk_entrepot IN (${lista(bodegas)})
                 GROUP BY fk_product`,
          )
        : Promise.resolve([]),
      this.filas(
        sql`SELECT fk_product, store_id, images_hash, image_pending
              FROM ${t('integrosecommerce_product')} WHERE fk_product IN (${lista(ids)})`,
      ),
    ]);
    for (const f of base) {
      out.set(n(f.rowid), {
        id: n(f.rowid),
        ref: s(f.ref),
        etiqueta: s(f.label),
        descripcion: s(f.description),
        precioTtc: s(f.price_ttc) || '0',
        tva: s(f.tva_tx) || '0',
        enVenta: n(f.tosell) === 1,
        // Con bodegas configuradas, el stock es el de ellas (0 si no tiene).
        stock: bodegas.length > 0 ? '0' : s(f.stock) || '0',
        barcode: s(f.barcode),
        codigoBarrasExtra: s(f.codigo_barras),
        ecommerce: n(f.ecommerce) === 1,
        categorias: [],
        codigos: [],
        control: null,
      });
    }
    for (const f of cats) out.get(n(f.fk_product))?.categorias.push(n(f.fk_categorie));
    for (const f of codigos) out.get(n(f.fk_product))?.codigos.push(s(f.barcode).trim());
    for (const f of stock) {
      const p = out.get(n(f.fk_product));
      if (p) p.stock = s(f.s) || '0';
    }
    for (const f of control) {
      const p = out.get(n(f.fk_product));
      if (!p) continue;
      const c: ControlProductoTienda = {
        idTienda: f.store_id === null || f.store_id === undefined ? null : n(f.store_id),
        huellaImagenes: s(f.images_hash),
        imagenPendiente: n(f.image_pending) === 1,
      };
      p.control = c;
    }
    return out;
  }

  /** Árbol de categorías de producto (integrosecommerce_category_parents). */
  async padres(): Promise<PadresCategorias> {
    const filas = await this.filas(
      sql`SELECT rowid, fk_parent FROM ${t('categorie')} WHERE type = 0`,
    );
    return new Map(filas.map((f) => [n(f.rowid), n(f.fk_parent)]));
  }

  /** Asociación categoría del ERP → tienda (categoryMap). */
  async mapa(): Promise<Map<number, AsociacionTienda>> {
    const filas = await this.filas(
      sql`SELECT fk_categorie, store_categoria, store_subcategoria
            FROM ${t('integrosecommerce_category')}
           WHERE store_categoria IS NOT NULL AND store_categoria <> ''`,
    );
    return new Map(
      filas.map((f) => [
        n(f.fk_categorie),
        { categoria: s(f.store_categoria), subcategoria: s(f.store_subcategoria) || null },
      ]),
    );
  }

  /** Posición de cada archivo de una carpeta de documentos (ecm_files), para ordenar imágenes. */
  async posiciones(carpeta: string): Promise<Map<string, number>> {
    const filas = await this.filas(
      sql`SELECT filename, position FROM ${t('ecm_files')} WHERE filepath = ${carpeta}`,
    );
    return new Map(filas.map((f) => [s(f.filename), n(f.position)]));
  }

  /** Control de un producto que ya no existe en el ERP (store_id y ref). */
  async control(id: number): Promise<{ idTienda: number | null; ref: string } | null> {
    const [f] = await this.filas(
      sql`SELECT store_id, ref FROM ${t('integrosecommerce_product')} WHERE fk_product = ${id}`,
    );
    if (!f) return null;
    return { idTienda: f.store_id === null ? null : n(f.store_id), ref: s(f.ref) };
  }

  async borrarControl(id: number): Promise<void> {
    await this.db.execute(
      sql`DELETE FROM ${t('integrosecommerce_product')} WHERE fk_product = ${id}`,
    );
  }

  async fijarIdTienda(id: number, idTienda: number): Promise<void> {
    await this.db.execute(
      sql`UPDATE ${t('integrosecommerce_product')} SET store_id = ${idTienda}
           WHERE fk_product = ${id}`,
    );
  }

  /**
   * Guarda el resultado (saveProductResult). Corrige el ERP clásico: al enviar bien ponía en 0 las
   * cuatro marcas de pendiente aunque un cambio (una venta que movió el stock, por ejemplo) hubiera
   * llegado mientras se enviaba, y ese cambio no se enviaba nunca. Aquí solo se limpia la marca
   * cuyo cambio es anterior al inicio de la carga (`cargado`); las demás siguen pendientes.
   */
  async guardarResultado(id: number, r: ResultadoProducto, cargado: string): Promise<void> {
    await this.db.execute(
      sql`INSERT IGNORE INTO ${t('integrosecommerce_product')} (fk_product) VALUES (${id})`,
    );
    let cambios: SQL[];
    if (r.accion === 'error') {
      cambios = [
        sql`last_error = ${primerosTexto(r.error ?? '', 2000)}`,
        sql`error_type = ${r.tipoError ?? 'datos'}, date_error = UTC_TIMESTAMP()`,
        sql`attempts = attempts + 1`,
      ];
    } else {
      const limpiar = (marca: string, fecha: string) =>
        sql`${sql.raw(marca)} = IF(${sql.raw(marca)} = 1 AND ${sql.raw(fecha)} >= ${cargado}, 1, 0)`;
      cambios = [
        limpiar('data_pending', 'date_data'),
        limpiar('price_pending', 'date_price'),
        limpiar('image_pending', 'date_image'),
        limpiar('stock_pending', 'date_stock'),
        sql`last_action = ${r.accion}, error_type = NULL, attempts = 0`,
        r.accion === 'omitido'
          ? sql`last_error = ${r.nota ? r.nota : null}`
          : sql`last_error = NULL, date_sync = UTC_TIMESTAMP(), external_id = ${r.externalId ?? null}`,
      ];
      if (r.idTienda) cambios.push(sql`store_id = ${r.idTienda}`);
      if (r.huella !== null && r.huella !== undefined) cambios.push(sql`images_hash = ${r.huella}`);
    }
    await this.db.execute(
      sql`UPDATE ${t('integrosecommerce_product')} SET ${sql.join(cambios, sql`, `)} WHERE fk_product = ${id}`,
    );
  }

  /**
   * Deja pendientes los productos cuyo "E-Commerce" o "En venta" cambió sin pasar por los avisos
   * (reconcilePublished): los que la tienda tiene retirados y ahora se publican, los que tiene
   * activos y ya no, y los publicados que nunca se enviaron. Devuelve cuántos.
   */
  async conciliar(entity: number): Promise<number> {
    const pub = sql.raw('(COALESCE(ef.ecommerce, 0) = 1 AND p.tosell = 1)');
    const [r1] = await this.db.execute(
      sql`UPDATE ${t('integrosecommerce_product')} s
            JOIN ${t('product')} p ON p.rowid = s.fk_product
            LEFT JOIN ${t('product_extrafields')} ef ON ef.fk_object = p.rowid
             SET s.data_pending = 1, s.date_data = UTC_TIMESTAMP(), s.error_type = NULL,
                 s.attempts = 0
           WHERE s.no_sync = 0 AND s.store_id IS NOT NULL AND s.data_pending = 0
             AND GREATEST(p.tms, COALESCE(ef.tms, p.tms)) >= COALESCE(s.date_sync, '1970-01-01')
             AND ((s.last_action = 'retirado' AND ${pub})
               OR (COALESCE(s.last_action, '') <> 'retirado' AND NOT ${pub}))`,
    );
    const [r2] = await this.db.execute(
      sql`INSERT INTO ${t('integrosecommerce_product')}
            (fk_product, data_pending, date_data, price_pending, date_price, image_pending,
             date_image, error_type, attempts)
          SELECT p.rowid, 1, UTC_TIMESTAMP(), 1, UTC_TIMESTAMP(), 1, UTC_TIMESTAMP(), NULL, 0
            FROM ${t('product')} p
            JOIN ${t('product_extrafields')} ef ON ef.fk_object = p.rowid
            LEFT JOIN ${t('integrosecommerce_product')} s ON s.fk_product = p.rowid
           WHERE ef.ecommerce = 1 AND p.tosell = 1 AND s.rowid IS NULL AND p.entity = ${entity}
           ORDER BY p.rowid
          ON DUPLICATE KEY UPDATE data_pending = 1`,
    );
    const filas = (r: unknown) => Number((r as { affectedRows?: number }).affectedRows ?? 0);
    return filas(r1) + filas(r2);
  }

  /**
   * INTEGROSECOMMERCE_ULTIMA_EJECUCION (saveLastRun → dolibarr_set_const): borra e inserta, en la
   * transacción del llamador. La lee la pantalla de productos.
   */
  async guardarUltimaEjecucion(tx: LegacyTx, json: string): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('const')}
           WHERE name = 'INTEGROSECOMMERCE_ULTIMA_EJECUCION' AND entity = 0`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('const')} (name, entity, value, type, visible, note)
          VALUES ('INTEGROSECOMMERCE_ULTIMA_EJECUCION', 0, ${json}, 'chaine', 0, '')`,
    );
  }
}

function primerosTexto(v: string, max: number): string {
  const c = Array.from(v);
  return c.length > max ? c.slice(0, max).join('') : v;
}
