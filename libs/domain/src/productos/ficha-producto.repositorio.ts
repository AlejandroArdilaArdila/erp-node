import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nOnulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const si = (v: unknown) => n(v) === 1;
/**
 * llx_product.duration → '8h' (como Product::fetch: preg_match('/([\d.]+)(\w+)/')). Sin número o en
 * cero ('h', '0s', '0', vacío: lo que deja el ERP clásico al guardar sin duración) → null.
 */
export function leerDuracion(v: unknown): string | null {
  const m = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(texto(v)?.trim() ?? '');
  if (!m || !(Number(m[1]) > 0)) return null;
  return `${Number(m[1])}${m[2]}`;
}
const aCategoria = (f: Fila) => ({
  id: n(f.id),
  texto: texto(f.label) ?? '',
  idPadre: nOnulo(f.fk_parent) || null,
  codigo: texto(f.codigo),
});

/** Campos que se editan en la ficha (crear y editar). */
export interface DatosProducto {
  ref: string;
  nombre: string;
  descripcion: string | null;
  /** 0 producto, 1 servicio. */
  tipo: 0 | 1;
  /**
   * Duración del servicio (llx_product.duration), formato del ERP clásico: número + unidad de
   * llx_c_units tipo time ('8h', '30mn', '2d'). Solo servicios; en productos siempre null.
   */
  duracion: string | null;
  enVenta: boolean;
  enCompra: boolean;
  url: string | null;
  /** integros_plantillas_contables.rowid: define el IVA y las retenciones. */
  idPlantilla: number;
  /** llx_product_barcode (varios por producto). */
  codigosBarras: string[];
  /** Categorías de producto (llx_categorie_product). */
  idsCategorias: number[];
  /**
   * Categorías de proveedor (tipo 1, las "líneas"): tabla propia del ERP
   * llx_erp_categorie_proveedor_producto (sql/2026-12-04_categorias-proveedor-producto.sql).
   */
  idsCategoriasProveedor: number[];
  idBodega: number | null;
  /** Texto decimal o null. */
  stockAlerta: string | null;
  stockDeseado: string | null;
  // Campos adicionales que usa el POS y la tienda en línea
  publicado: boolean;
  ecommerce: boolean;
  ventaGramos: boolean;
  ventaPrecio: boolean;
  ventaCantidad: boolean;
  productoPuntos: boolean;
  cantidadPuntos: number | null;
  /** % del descuento global del POS que aplica (0 a 100). */
  descuentoGlobal: string;
  aplicaFlete: boolean;
  consignacion: boolean;
  retiro: boolean;
  resumenCierreCaja: boolean;
}

export interface ProductoFicha extends DatosProducto {
  id: number;
  plantilla: string | null;
  /** IVA % (de la plantilla), texto decimal. */
  iva: string;
  /** Precios vigentes (texto decimal, 2 decimales). Se cambian en la pestaña Precios. */
  precioVenta: string;
  precioSinIva: string;
  precioMinimo: string | null;
  costo: string | null;
  /** Existencias por bodega y total (texto decimal). */
  stock: string;
  stockPorBodega: Array<{ idBodega: number; bodega: string; cantidad: string }>;
  creado: string | null;
  modificado: string | null;
}

export const ETIQUETAS_PRODUCTO: Record<keyof DatosProducto, string> = {
  ref: 'Ref',
  nombre: 'Etiqueta',
  descripcion: 'Descripción',
  tipo: 'Tipo',
  duracion: 'Duración',
  enVenta: 'En venta',
  enCompra: 'En compra',
  url: 'URL pública',
  idPlantilla: 'Plantilla contable',
  codigosBarras: 'Códigos de barras',
  idsCategorias: 'Categorías',
  idsCategoriasProveedor: 'Categorías de proveedor',
  idBodega: 'Bodega por defecto',
  stockAlerta: 'Stock de alerta',
  stockDeseado: 'Stock deseado',
  publicado: 'Publicado (POS)',
  ecommerce: 'E-commerce',
  ventaGramos: 'Venta por gramos',
  ventaPrecio: 'Venta por precio',
  ventaCantidad: 'Venta por cantidad',
  productoPuntos: 'Redimible con puntos',
  cantidadPuntos: 'Puntos para redimir',
  descuentoGlobal: 'Descuento global (%)',
  aplicaFlete: 'Aplica flete',
  consignacion: 'Consignación (POS)',
  retiro: 'Retiro (POS)',
  resumenCierreCaja: 'En el resumen del cierre de caja',
};

/** Precio que se guarda (llx_product y su historial llx_product_price). Texto decimal. */
export interface PrecioProducto {
  precioSinIva: string;
  precioVenta: string;
  minimoSinIva: string;
  minimo: string;
  iva: string;
}

/**
 * Tablas con datos PROPIOS del producto, que se borran con él (como Product::delete): precios e
 * historial, códigos de barras, categorías, campos adicionales, traducciones, existencias en cero y
 * el historial de precios de integros. Cualquier otra fila que lo use (facturas, pedidos,
 * movimientos, promociones, packs…) impide eliminarlo.
 */
const PROPIAS: Record<string, string> = {
  product_price: 'fk_product',
  product_barcode: 'fk_product',
  categorie_product: 'fk_product',
  erp_categorie_proveedor_producto: 'fk_product',
  product_lang: 'fk_product',
  product_customer_price: 'fk_product',
  product_customer_price_log: 'fk_product',
  product_fournisseur_price: 'fk_product',
  product_fournisseur_price_log: 'fk_product_fournisseur',
  product_stock: 'fk_product',
  integros_productos_precios: 'id_producto',
  integros_product_impuestos_extra: 'fk_product',
  integrosecommerce_product: 'fk_product',
};
/** Columnas que apuntan a un producto en Dolibarr y en los módulos propios. */
const COLUMNAS_PRODUCTO = [
  'fk_product',
  'fk_producto',
  'id_producto',
  'product_id',
  'fk_product_pere',
  'fk_product_fils',
  'fk_product_regalo',
];
const MS_POR_CONSULTA = 5000;
const EN_PARALELO = 6;
const VIGENCIA_MS = 10 * 60_000;

/** Acceso a llx_product y sus tablas para la ficha de productos de la aplicación web. */
@Injectable()
export class FichaProductoRepositorio {
  private cacheColumnas: { hasta: number; columnas: Map<string, string[]> } | null = null;

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async ficha(ej: LegacyEjecutor, id: number, entity: number): Promise<ProductoFicha | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT p.rowid, p.ref, p.label, p.description, p.fk_product_type, p.duration, p.tosell, p.tobuy,
                 p.url, p.fk_default_warehouse,
                 CAST(p.seuil_stock_alerte AS DECIMAL(24,2)) AS alerta,
                 CAST(p.desiredstock AS DECIMAL(24,2)) AS deseado,
                 CAST(p.price_ttc AS DECIMAL(24,2)) AS precio_ttc,
                 CAST(p.price AS DECIMAL(24,2)) AS precio,
                 CAST(p.price_min_ttc AS DECIMAL(24,2)) AS minimo,
                 CAST(p.cost_price AS DECIMAL(24,2)) AS costo,
                 CAST(p.tva_tx AS DECIMAL(7,2)) AS iva,
                 CAST(COALESCE(p.stock, 0) AS DECIMAL(24,2)) AS stock,
                 DATE_FORMAT(p.datec, '%Y-%m-%d %H:%i:%s') AS creado,
                 DATE_FORMAT(p.tms, '%Y-%m-%d %H:%i:%s') AS modificado,
                 pe.fk_plantilla_contable, pc.ref AS plantilla,
                 pe.producto_publicado, pe.ecommerce, pe.venta_gramos, pe.venta_precio,
                 pe.venta_cantidad, pe.producto_puntos, pe.cantidad_puntos,
                 CAST(pe.descuento_global AS DECIMAL(7,2)) AS descuento_global,
                 pe.aplica_flete, pe.consignacion, pe.retiro, pe.resumen_cierre_caja,
                 pe.rowid AS conExtras
          FROM ${t('product')} p
          LEFT JOIN ${t('product_extrafields')} pe ON pe.fk_object = p.rowid
          LEFT JOIN ${t('integros_plantillas_contables')} pc ON pc.rowid = pe.fk_plantilla_contable
          WHERE p.rowid = ${id} AND p.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    const [codigos, categorias, categoriasProveedor, stock] = await Promise.all([
      this.filas(
        ej,
        sql`SELECT barcode FROM ${t('product_barcode')} WHERE fk_product = ${id} ORDER BY rowid`,
      ),
      this.filas(
        ej,
        sql`SELECT fk_categorie FROM ${t('categorie_product')} WHERE fk_product = ${id}
            ORDER BY fk_categorie`,
      ),
      this.filas(
        ej,
        sql`SELECT fk_categorie FROM ${t('erp_categorie_proveedor_producto')}
            WHERE fk_product = ${id} ORDER BY fk_categorie`,
      ),
      this.filas(
        ej,
        sql`SELECT ps.fk_entrepot, e.ref, CAST(ps.reel AS DECIMAL(24,2)) AS reel
            FROM ${t('product_stock')} ps JOIN ${t('entrepot')} e ON e.rowid = ps.fk_entrepot
            WHERE ps.fk_product = ${id} ORDER BY e.ref`,
      ),
    ]);
    const extras = f.conExtras !== null && f.conExtras !== undefined;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      descripcion: texto(f.description),
      tipo: n(f.fk_product_type) === 1 ? 1 : 0,
      duracion: n(f.fk_product_type) === 1 ? leerDuracion(f.duration) : null,
      enVenta: si(f.tosell),
      enCompra: si(f.tobuy),
      url: texto(f.url),
      idPlantilla: n(f.fk_plantilla_contable),
      plantilla: texto(f.plantilla),
      iva: texto(f.iva) ?? '0.00',
      codigosBarras: codigos.map((c) => String(c.barcode as string)),
      idsCategorias: categorias.map((c) => n(c.fk_categorie)),
      idsCategoriasProveedor: categoriasProveedor.map((c) => n(c.fk_categorie)),
      idBodega: nOnulo(f.fk_default_warehouse) || null,
      stockAlerta: texto(f.alerta),
      stockDeseado: texto(f.deseado),
      // Sin fila de extrafields: valores por defecto de Dolibarr (publicado = 1).
      publicado: extras ? f.producto_publicado === null || si(f.producto_publicado) : true,
      ecommerce: si(f.ecommerce),
      ventaGramos: si(f.venta_gramos),
      ventaPrecio: si(f.venta_precio),
      ventaCantidad: si(f.venta_cantidad),
      productoPuntos: si(f.producto_puntos),
      cantidadPuntos: nOnulo(f.cantidad_puntos),
      descuentoGlobal: texto(f.descuento_global) ?? '100.00',
      aplicaFlete: si(f.aplica_flete),
      consignacion: si(f.consignacion),
      retiro: si(f.retiro),
      resumenCierreCaja: si(f.resumen_cierre_caja),
      precioVenta: texto(f.precio_ttc) ?? '0.00',
      precioSinIva: texto(f.precio) ?? '0.00',
      precioMinimo: texto(f.minimo),
      costo: texto(f.costo),
      stock: texto(f.stock) ?? '0.00',
      stockPorBodega: stock.map((s) => ({
        idBodega: n(s.fk_entrepot),
        bodega: texto(s.ref) ?? '',
        cantidad: texto(s.reel) ?? '0.00',
      })),
      creado: texto(f.creado),
      modificado: texto(f.modificado),
    };
  }

  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('product')} WHERE rowid = ${id} FOR UPDATE`);
  }

  async refEnUso(ej: LegacyEjecutor, ref: string, entity: number, excepto: number | null) {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('product')} WHERE ref = ${ref} AND entity = ${entity}
          ${excepto ? sql`AND rowid <> ${excepto}` : sql``} LIMIT 1`,
    );
    return Boolean(f);
  }

  /**
   * Códigos de barras que ya usa otro producto o un pack (checkBarcodeExists de integros). Se
   * llama dentro del candado del catálogo: dos altas a la vez no repiten un código.
   */
  async codigosEnUso(
    ej: LegacyEjecutor,
    codigos: string[],
    excepto: number | null,
  ): Promise<Array<{ codigo: string; ref: string }>> {
    if (codigos.length === 0) return [];
    const lista = sql.join(
      codigos.map((c) => sql`${c}`),
      sql`, `,
    );
    const filas = await this.filas(
      ej,
      sql`SELECT b.barcode AS codigo, p.ref FROM ${t('product_barcode')} b
            JOIN ${t('product')} p ON p.rowid = b.fk_product
          WHERE b.barcode IN (${lista}) ${excepto ? sql`AND b.fk_product <> ${excepto}` : sql``}
          UNION ALL
          SELECT pk.ref AS codigo, CONCAT('pack ', pk.ref) AS ref FROM ${t('product_packs')} pk
          WHERE pk.ref IN (${lista})`,
    );
    return filas.map((f) => ({ codigo: String(f.codigo as string), ref: String(f.ref as string) }));
  }

  private columnas(d: DatosProducto, idAutor: number): SQL {
    return sql`ref = ${d.ref}, label = ${d.nombre}, description = ${d.descripcion},
      fk_product_type = ${d.tipo}, tosell = ${d.enVenta ? 1 : 0}, tobuy = ${d.enCompra ? 1 : 0},
      url = ${d.url}, fk_default_warehouse = ${d.idBodega},
      seuil_stock_alerte = ${d.stockAlerta}, desiredstock = ${d.stockDeseado},
      fk_user_modif = ${idAutor}
      ${d.tipo === 1 ? sql`, duration = ${d.duracion ?? ''}` : sql``}`;
  }

  /**
   * Bodegas donde el producto tiene existencias distintas de cero (llx_product_stock.reel), para no
   * convertir en servicio un producto con inventario. Dentro de la transacción, con el producto ya
   * bloqueado.
   */
  async existenciasDistintasDeCero(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<Array<{ bodega: string; cantidad: string }>> {
    const filas = await this.filas(
      ej,
      sql`SELECT COALESCE(e.ref, CONCAT('#', ps.fk_entrepot)) AS ref,
                 CAST(ps.reel AS DECIMAL(24,4)) AS reel
          FROM ${t('product_stock')} ps LEFT JOIN ${t('entrepot')} e ON e.rowid = ps.fk_entrepot
          WHERE ps.fk_product = ${id} AND ps.reel <> 0 ORDER BY ref`,
    );
    return filas.map((f) => ({ bodega: texto(f.ref) ?? '', cantidad: texto(f.reel) ?? '0' }));
  }

  async crear(
    tx: LegacyEjecutor,
    d: DatosProducto,
    precio: PrecioProducto,
    entity: number,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('product')} SET ${this.columnas(d, idAutor)}, entity = ${entity},
          datec = ${ahora}, fk_user_author = ${idAutor}, price = ${precio.precioSinIva},
          price_ttc = ${precio.precioVenta}, price_min = ${precio.minimoSinIva},
          price_min_ttc = ${precio.minimo}, price_base_type = 'TTC', tva_tx = ${precio.iva},
          localtax1_tx = 0, localtax2_tx = 0`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, id: number, d: DatosProducto, idAutor: number) {
    await tx.execute(
      sql`UPDATE ${t('product')} SET ${this.columnas(d, idAutor)} WHERE rowid = ${id}`,
    );
  }

  /** Solo las columnas de la ficha; las demás del extrafield (impuestos, unidades…) se conservan. */
  async guardarExtras(tx: LegacyEjecutor, id: number, d: DatosProducto): Promise<void> {
    const valores = sql`fk_plantilla_contable = ${String(d.idPlantilla)},
      producto_publicado = ${d.publicado ? 1 : 0}, ecommerce = ${d.ecommerce ? 1 : 0},
      venta_gramos = ${d.ventaGramos ? 1 : 0}, venta_precio = ${d.ventaPrecio ? 1 : 0},
      venta_cantidad = ${d.ventaCantidad ? 1 : 0}, producto_puntos = ${d.productoPuntos ? 1 : 0},
      cantidad_puntos = ${d.cantidadPuntos}, descuento_global = ${d.descuentoGlobal},
      aplica_flete = ${d.aplicaFlete ? 1 : 0}, consignacion = ${d.consignacion ? 1 : 0},
      retiro = ${d.retiro ? 1 : 0}, resumen_cierre_caja = ${d.resumenCierreCaja ? 1 : 0}`;
    await tx.execute(
      sql`INSERT INTO ${t('product_extrafields')} SET fk_object = ${id}, ${valores}
          ON DUPLICATE KEY UPDATE ${valores}`,
    );
  }

  async guardarCodigos(tx: LegacyEjecutor, id: number, codigos: string[], ahora: string) {
    await tx.execute(sql`DELETE FROM ${t('product_barcode')} WHERE fk_product = ${id}`);
    for (const c of codigos) {
      await tx.execute(
        sql`INSERT INTO ${t('product_barcode')} (fk_product, barcode, datec) VALUES (${id}, ${c}, ${ahora})`,
      );
    }
  }

  async guardarCategoriasProveedor(tx: LegacyEjecutor, id: number, ids: number[]) {
    await tx.execute(
      sql`DELETE FROM ${t('erp_categorie_proveedor_producto')} WHERE fk_product = ${id}`,
    );
    for (const c of ids) {
      await tx.execute(
        sql`INSERT INTO ${t('erp_categorie_proveedor_producto')} (fk_categorie, fk_product)
            VALUES (${c}, ${id})`,
      );
    }
  }

  async guardarCategorias(tx: LegacyEjecutor, id: number, ids: number[]) {
    await tx.execute(sql`DELETE FROM ${t('categorie_product')} WHERE fk_product = ${id}`);
    for (const c of ids) {
      await tx.execute(
        sql`INSERT INTO ${t('categorie_product')} (fk_categorie, fk_product) VALUES (${c}, ${id})`,
      );
    }
  }

  /**
   * Fija el precio y deja su historial (Product::updatePrice + el trigger de precios de integros):
   * llx_product, una fila en llx_product_price y una en llx_integros_productos_precios ("No
   * etiquetado", para reimprimir etiquetas).
   */
  async fijarPrecio(
    tx: LegacyEjecutor,
    a: {
      id: number;
      precio: PrecioProducto;
      anterior: string | null;
      idAutor: number;
      ahora: string;
      entity: number;
      /** Margen % con que se calculó (pestaña Precios), en la fila del historial de integros. */
      margen?: string | null;
      /** false: sin fila nueva en la lista de precios de integros (se está confirmando una). */
      historial?: boolean;
    },
  ): Promise<void> {
    const p = a.precio;
    await tx.execute(
      sql`UPDATE ${t('product')} SET price = ${p.precioSinIva}, price_ttc = ${p.precioVenta},
            price_min = ${p.minimoSinIva}, price_min_ttc = ${p.minimo}, price_base_type = 'TTC',
            tva_tx = ${p.iva}, fk_user_modif = ${a.idAutor}
          WHERE rowid = ${a.id}`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('product_price')} (entity, fk_product, date_price, price_level, price,
            price_ttc, price_min, price_min_ttc, price_base_type, tva_tx, recuperableonly,
            localtax1_tx, localtax1_type, localtax2_tx, localtax2_type, fk_user_author, tosell,
            price_by_qty)
          VALUES (${a.entity}, ${a.id}, ${a.ahora}, 1, ${p.precioSinIva}, ${p.precioVenta},
            ${p.minimoSinIva}, ${p.minimo}, 'TTC', ${p.iva}, 0, 0, '0', 0, '0', ${a.idAutor}, 1, 0)`,
    );
    if (a.historial === false) return;
    await tx.execute(
      // price_level 0 = precio único (como el trigger de Precios: $object->level de updatePrice).
      sql`INSERT INTO ${t('integros_productos_precios')} (id_producto, precio_anterior,
            precio_venta, price_level, estado, entity, etiquetado, precio_minimo, margen)
          VALUES (${a.id}, ${a.anterior}, ${p.precioVenta}, 0, 1, ${a.entity}, 'No etiquetado',
            ${p.minimo}, ${a.margen ?? null})`,
    );
  }

  /**
   * Base del margen (preciosDatosEditorPrecio de integros): último precio de proveedor activo con su
   * descuento o, si no hay, el costo del producto; y el margen del último cambio de precio.
   */
  async baseMargen(id: number): Promise<{
    compra: string | null;
    deProveedor: boolean;
    margen: string | null;
  }> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT
            (SELECT CAST(pfp.unitprice * (1 - COALESCE(pfp.remise_percent, 0) / 100) AS DECIMAL(24,4))
               FROM ${t('product_fournisseur_price')} pfp
              WHERE pfp.fk_product = p.rowid AND pfp.status = 1
              ORDER BY pfp.datec DESC, pfp.rowid DESC LIMIT 1) AS proveedor,
            CAST(p.cost_price AS DECIMAL(24,4)) AS costo,
            (SELECT CAST(ipp.margen AS DECIMAL(10,2)) FROM ${t('integros_productos_precios')} ipp
              WHERE ipp.id_producto = p.rowid ORDER BY ipp.rowid DESC LIMIT 1) AS margen
          FROM ${t('product')} p WHERE p.rowid = ${id}`,
    );
    const proveedor = texto(f?.proveedor);
    return {
      compra: proveedor ?? texto(f?.costo),
      deProveedor: proveedor !== null,
      margen: texto(f?.margen),
    };
  }

  /** Historial de precios de venta (llx_product_price), del más reciente al más antiguo. */
  async historialPrecios(id: number, desde: number, cantidad: number) {
    const nombre = sql.raw(
      `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.firstname, u.lastname)), ''), u.login)`,
    );
    const [conteo, filas] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT COUNT(*) AS total FROM ${t('product_price')} WHERE fk_product = ${id}`,
      ),
      this.filas(
        this.db,
        sql`SELECT pp.rowid, DATE_FORMAT(pp.date_price, '%Y-%m-%d %H:%i:%s') AS fecha,
                   CAST(pp.price_ttc AS DECIMAL(24,2)) AS ttc, CAST(pp.price AS DECIMAL(24,2)) AS ht,
                   CAST(pp.price_min_ttc AS DECIMAL(24,2)) AS minimo,
                   CAST(pp.tva_tx AS DECIMAL(7,2)) AS iva, pp.price_level AS nivel, ${nombre} AS autor
              FROM ${t('product_price')} pp
              LEFT JOIN ${t('user')} u ON u.rowid = pp.fk_user_author
             WHERE pp.fk_product = ${id}
             ORDER BY pp.date_price DESC, pp.rowid DESC
             LIMIT ${cantidad} OFFSET ${desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      historial: filas.map((f) => ({
        id: n(f.rowid),
        fecha: texto(f.fecha) ?? '',
        precioVenta: texto(f.ttc) ?? '0.00',
        precioSinIva: texto(f.ht) ?? '0.00',
        precioMinimo: texto(f.minimo),
        iva: texto(f.iva) ?? '0.00',
        nivel: n(f.nivel),
        autor: texto(f.autor),
      })),
    };
  }

  /** Cola de la tienda en línea (integrosecommerce_mark_product): qué hay que reenviar. */
  async marcarEcommerce(
    tx: LegacyEjecutor,
    id: number,
    ref: string,
    partes: { datos?: boolean; precio?: boolean; imagen?: boolean },
  ): Promise<void> {
    const d = partes.datos ? 1 : 0;
    const p = partes.precio ? 1 : 0;
    const i = partes.imagen ? 1 : 0;
    await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_product')} (fk_product, ref, data_pending, date_data,
            price_pending, date_price, image_pending, date_image, stock_pending, attempts, no_sync)
          VALUES (${id}, ${ref}, ${d}, IF(${d} = 1, UTC_TIMESTAMP(), NULL), ${p},
            IF(${p} = 1, UTC_TIMESTAMP(), NULL), ${i}, IF(${i} = 1, UTC_TIMESTAMP(), NULL), 0, 0, 0)
          ON DUPLICATE KEY UPDATE ref = VALUES(ref),
            data_pending = GREATEST(data_pending, ${d}),
            date_data = IF(${d} = 1, UTC_TIMESTAMP(), date_data),
            price_pending = GREATEST(price_pending, ${p}),
            date_price = IF(${p} = 1, UTC_TIMESTAMP(), date_price),
            image_pending = GREATEST(image_pending, ${i}),
            date_image = IF(${i} = 1, UTC_TIMESTAMP(), date_image),
            error_type = NULL, attempts = 0`,
    );
  }

  /**
   * Datos pendientes en la tienda para los productos que van a ella (extrafield ecommerce = 1) o
   * que ya se enviaron (los demás no se tocan). Por lotes de 500.
   */
  async marcarDatosEcommerce(tx: LegacyEjecutor, ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 500) {
      const lote = sql.join(
        ids.slice(i, i + 500).map((x) => sql`${x}`),
        sql`, `,
      );
      await tx.execute(
        sql`INSERT INTO ${t('integrosecommerce_product')} (fk_product, ref, data_pending, date_data,
              price_pending, image_pending, stock_pending, attempts, no_sync)
            SELECT p.rowid, p.ref, 1, UTC_TIMESTAMP(), 0, 0, 0, 0, 0
              FROM ${t('product')} p
              LEFT JOIN ${t('product_extrafields')} pe ON pe.fk_object = p.rowid
             WHERE p.rowid IN (${lote})
               AND (pe.ecommerce = 1 OR EXISTS (
                     SELECT 1 FROM ${t('integrosecommerce_product')} ip
                      WHERE ip.fk_product = p.rowid AND ip.external_id IS NOT NULL
                        AND ip.external_id <> ''))
            ON DUPLICATE KEY UPDATE ref = VALUES(ref), data_pending = 1,
              date_data = UTC_TIMESTAMP(), error_type = NULL, attempts = 0`,
      );
    }
  }

  async enEcommerce(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS hay FROM ${t('integrosecommerce_product')}
          WHERE fk_product = ${id} AND external_id IS NOT NULL AND external_id <> '' LIMIT 1`,
    );
    return Boolean(f);
  }

  /** Evento de agenda del producto (AC_PRODUCT_*). */
  async registrarEvento(
    tx: LegacyEjecutor,
    e: {
      codigo: string;
      titulo: string;
      nota: string;
      idProducto: number | null;
      idAutor: number;
      ahora: string;
      entity: number;
    },
  ): Promise<number | null> {
    const [tipo] = await this.filas(
      tx,
      sql`SELECT id FROM ${t('c_actioncomm')} WHERE code = 'AC_OTH_AUTO' LIMIT 1`,
    );
    if (!tipo) return null;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, datec, datep, datep2, durationp, fk_action, code, note,
        fk_user_author, fk_user_action, label, percent, priority, fulldayevent, location,
        transparency, fk_element, elementtype, entity, status)
      VALUES ('(PROV)', ${e.ahora}, ${e.ahora}, ${e.ahora}, 0, ${n(tipo.id)}, ${e.codigo},
        ${e.nota}, ${e.idAutor}, ${e.idAutor}, ${e.titulo.slice(0, 255)}, -1, 0, 0, '', 0,
        ${e.idProducto}, 'product', ${e.entity}, 0)`);
    const idEvento = (r as unknown as { insertId: number }).insertId;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, mandatory,
        transparency, answer_status)
      VALUES (${idEvento}, 'user', ${e.idAutor}, 0, 0, 0)`);
    return idEvento;
  }

  /** Detalle de cambios de la auditoría de integros (módulo productos). */
  async registrarCambios(
    tx: LegacyEjecutor,
    a: {
      idProducto: number;
      idEvento: number | null;
      idAutor: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
      card?: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('productos', ${a.card ?? '/product/card.php'}, 'product', ${a.idProducto},
        ${a.idEvento}, ${a.idAutor}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }

  /** Borra el producto y sus datos propios (se llama solo si no tiene registros). */
  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    // El historial de precios de proveedor apunta al precio, no al producto: va primero.
    await tx.execute(
      sql`DELETE FROM ${t('product_fournisseur_price_log')} WHERE fk_product_fournisseur IN
          (SELECT rowid FROM (SELECT rowid FROM ${t('product_fournisseur_price')}
                              WHERE fk_product = ${id}) pf)`,
    );
    for (const [tabla, col] of Object.entries(PROPIAS)) {
      if (tabla === 'product_fournisseur_price_log') continue;
      await tx.execute(sql`DELETE FROM ${t(tabla)} WHERE ${sql.raw(col)} = ${id}`);
    }
    await tx.execute(sql`DELETE FROM ${t('product_extrafields')} WHERE fk_object = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('product')} WHERE rowid = ${id}`);
  }

  // ── Notas y eventos (pestañas) ───────────────────────────────────────────────────────────

  async notas(ej: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT note_public, note FROM ${t('product')} WHERE rowid = ${id}`,
    );
    return { publica: texto(f?.note_public), privada: texto(f?.note) };
  }

  async guardarNotas(
    tx: LegacyEjecutor,
    id: number,
    notas: { publica: string | null; privada: string | null },
    idAutor: number,
  ) {
    await tx.execute(
      sql`UPDATE ${t('product')} SET note_public = ${notas.publica}, note = ${notas.privada},
            fk_user_modif = ${idAutor} WHERE rowid = ${id}`,
    );
  }

  /** Eventos de la agenda del producto; `soloDe`: solo los del usuario (sin ver toda la agenda). */
  async eventos(id: number, soloDe: number | null, desde: number, cantidad: number) {
    const propio =
      soloDe === null
        ? sql``
        : sql`AND (a.fk_user_author = ${soloDe} OR a.fk_user_action = ${soloDe} OR EXISTS (
              SELECT 1 FROM ${t('actioncomm_resources')} r
              WHERE r.fk_actioncomm = a.id AND r.element_type = 'user' AND r.fk_element = ${soloDe}))`;
    const nombre = (alias: string) =>
      sql.raw(
        `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ${alias}.firstname, ${alias}.lastname)), ''), ${alias}.login)`,
      );
    const donde = sql`a.fk_element = ${id} AND a.elementtype = 'product' ${propio}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS total FROM ${t('actioncomm')} a WHERE ${donde}`),
      this.filas(
        this.db,
        sql`SELECT a.id, DATE_FORMAT(a.datep, '%Y-%m-%d %H:%i:%s') AS fecha,
                   DATE_FORMAT(a.datep2, '%Y-%m-%d %H:%i:%s') AS fin, a.code AS codigo,
                   c.libelle AS tipo, a.label AS titulo, a.note AS nota, a.percent AS porcentaje,
                   ${nombre('ua')} AS autor, ${nombre('ub')} AS asignado, s.nom AS tercero
            FROM ${t('actioncomm')} a
            LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
            LEFT JOIN ${t('user')} ua ON ua.rowid = a.fk_user_author
            LEFT JOIN ${t('user')} ub ON ub.rowid = a.fk_user_action
            LEFT JOIN ${t('societe')} s ON s.rowid = a.fk_soc
            WHERE ${donde}
            ORDER BY a.datep DESC, a.id DESC
            LIMIT ${cantidad} OFFSET ${desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      eventos: filas.map((f) => ({
        id: n(f.id),
        fecha: texto(f.fecha) ?? '',
        fin: texto(f.fin),
        codigo: texto(f.codigo),
        tipo: texto(f.tipo),
        titulo: texto(f.titulo) ?? '',
        nota: texto(f.nota),
        porcentaje: n(f.porcentaje),
        autor: texto(f.autor),
        asignado: texto(f.asignado),
        tercero: texto(f.tercero),
      })),
    };
  }

  // ── Referencias (para eliminar) ──────────────────────────────────────────────────────────

  private async columnasReferencia(): Promise<Map<string, string[]>> {
    if (this.cacheColumnas && this.cacheColumnas.hasta > Date.now()) {
      return this.cacheColumnas.columnas;
    }
    const filas = await this.filas(
      this.db,
      sql`SELECT table_name AS tabla, column_name AS columna FROM information_schema.columns
          WHERE table_schema = DATABASE()
            AND table_name LIKE ${`${PREFIJO_LEGADO.replace(/_/g, '\\_')}%`}
            AND data_type IN ('int', 'bigint', 'smallint', 'mediumint')
            AND column_name IN (${sql.join(
              COLUMNAS_PRODUCTO.map((c) => sql`${c}`),
              sql`, `,
            )})
          ORDER BY table_name, column_name`,
    );
    const columnas = new Map<string, string[]>();
    for (const f of filas) {
      const tabla = String(f.tabla).slice(PREFIJO_LEGADO.length);
      if (tabla in PROPIAS) continue;
      columnas.set(tabla, [...(columnas.get(tabla) ?? []), String(f.columna)]);
    }
    this.cacheColumnas = { hasta: Date.now() + VIGENCIA_MS, columnas };
    return columnas;
  }

  /** Tablas con algún registro que use el producto (y existencias distintas de cero). */
  async registrosDe(id: number): Promise<{ tablas: string[]; sinRevisar: string[] }> {
    const pendientes = [...(await this.columnasReferencia()).entries()];
    const tablas: string[] = [];
    const sinRevisar: string[] = [];
    const revisar = async ([tabla, cols]: [string, string[]]) => {
      const condicion = sql.join(
        cols.map((c) => sql`${sql.raw(`\`${c}\``)} = ${id}`),
        sql` OR `,
      );
      try {
        const [f] = await this.filas(
          this.db,
          sql`SELECT /*+ MAX_EXECUTION_TIME(${sql.raw(String(MS_POR_CONSULTA))}) */
                EXISTS(SELECT 1 FROM ${sql.raw(`\`${PREFIJO_LEGADO}${tabla}\``)}
                       WHERE (${condicion})) AS hay`,
        );
        if (n(f?.hay) === 1) tablas.push(tabla);
      } catch {
        sinRevisar.push(tabla);
      }
    };
    await Promise.all(
      Array.from({ length: EN_PARALELO }, async () => {
        for (let p = pendientes.shift(); p; p = pendientes.shift()) await revisar(p);
      }),
    );
    const [stock] = await this.filas(
      this.db,
      sql`SELECT 1 AS hay FROM ${t('product_stock')} WHERE fk_product = ${id} AND reel <> 0 LIMIT 1`,
    );
    if (stock) tablas.push('product_stock');
    return { tablas: tablas.sort(), sinRevisar: sinRevisar.sort() };
  }

  // ── Catálogos ────────────────────────────────────────────────────────────────────────────

  async catalogos(entity: number) {
    const [plantillas, categorias, categoriasProveedor, bodegas] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT pc.rowid AS id, pc.ref,
              (SELECT MAX(cc.porcentaje) FROM ${t('integros_plantillas_contables_cuentas')} pcc
                 JOIN ${t('cuentas_contables')} cc ON cc.codigo = pcc.cuenta
                  AND COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) = 4
               WHERE pcc.fk_plantilla = pc.rowid) AS iva
            FROM ${t('integros_plantillas_contables')} pc ORDER BY pc.ref`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, label, fk_parent, codigo FROM ${t('categorie')}
            WHERE type = 0 AND entity IN (0, ${entity}) ORDER BY label`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, label, fk_parent, codigo FROM ${t('categorie')}
            WHERE type = 1 AND entity IN (0, ${entity}) ORDER BY label`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, ref FROM ${t('entrepot')}
            WHERE statut = 1 AND entity IN (0, ${entity}) ORDER BY ref`,
      ),
    ]);
    return {
      plantillas: plantillas.map((f) => ({
        id: n(f.id),
        texto: texto(f.ref) ?? '',
        /** Porcentaje de la cuenta de IVA (0.19000); null: sin IVA (exentos, excluidos). */
        porcentaje: texto(f.iva),
      })),
      categorias: categorias.map(aCategoria),
      categoriasProveedor: categoriasProveedor.map(aCategoria),
      bodegas: bodegas.map((f) => ({ id: n(f.id), texto: texto(f.ref) ?? '' })),
    };
  }
}
