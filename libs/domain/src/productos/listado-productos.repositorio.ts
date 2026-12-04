import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { sql } from 'drizzle-orm';

/** Categorías del producto, separadas por coma (llx_categorie_product). */
const CATEGORIAS = `(SELECT GROUP_CONCAT(c.label ORDER BY c.label SEPARATOR ', ')
  FROM ${PREFIJO_LEGADO}categorie_product cp
  JOIN ${PREFIJO_LEGADO}categorie c ON c.rowid = cp.fk_categorie
  WHERE cp.fk_product = p.rowid)`;
/**
 * Categorías de proveedor del producto (las "líneas"; tabla propia del ERP), con su código rápido
 * delante para poder filtrar por él: "LIC · Licores".
 */
const CATEGORIAS_PROVEEDOR = `(SELECT GROUP_CONCAT(
    IF(c.codigo IS NULL, c.label, CONCAT(c.codigo, ' · ', c.label)) ORDER BY c.label SEPARATOR ', ')
  FROM ${PREFIJO_LEGADO}erp_categorie_proveedor_producto cpp
  JOIN ${PREFIJO_LEGADO}categorie c ON c.rowid = cpp.fk_categorie
  WHERE cpp.fk_product = p.rowid)`;
/** Códigos de barras del producto (llx_product_barcode: varios por producto). */
const CODIGOS = `(SELECT GROUP_CONCAT(b.barcode ORDER BY b.rowid SEPARATOR ', ')
  FROM ${PREFIJO_LEGADO}product_barcode b WHERE b.fk_product = p.rowid)`;
/** Producto con sus campos adicionales y su plantilla contable (define IVA y retenciones). */
const DESDE = sql.raw(`${PREFIJO_LEGADO}product p
  LEFT JOIN ${PREFIJO_LEGADO}product_extrafields pe ON pe.fk_object = p.rowid
  LEFT JOIN ${PREFIJO_LEGADO}integros_plantillas_contables pc ON pc.rowid = pe.fk_plantilla_contable`);

/**
 * Columnas del listado de productos (expresiones SQL fijas: el usuario elige campo, operador y
 * valores, nunca SQL). Montos: DECIMAL a texto en la respuesta.
 */
export const CAMPOS_PRODUCTO = {
  id: { sql: 'p.rowid', tipo: 'numero' },
  ref: { sql: 'p.ref', tipo: 'texto' },
  nombre: { sql: 'p.label', tipo: 'texto' },
  codigoBarras: { sql: CODIGOS, tipo: 'texto' },
  categorias: { sql: CATEGORIAS, tipo: 'texto' },
  categoriasProveedor: { sql: CATEGORIAS_PROVEEDOR, tipo: 'texto' },
  precioVenta: { sql: 'p.price_ttc', tipo: 'numero' },
  precioSinIva: { sql: 'p.price', tipo: 'numero' },
  iva: { sql: 'p.tva_tx', tipo: 'numero' },
  plantilla: { sql: 'pc.ref', tipo: 'texto' },
  costo: { sql: 'p.cost_price', tipo: 'numero' },
  stock: { sql: 'COALESCE(p.stock, 0)', tipo: 'numero' },
  stockAlerta: { sql: 'p.seuil_stock_alerte', tipo: 'numero' },
  tipo: { sql: 'p.fk_product_type', tipo: 'lista', valores: ['0', '1'] },
  enVenta: { sql: 'p.tosell', tipo: 'lista', valores: ['1', '0'] },
  enCompra: { sql: 'p.tobuy', tipo: 'lista', valores: ['1', '0'] },
  publicado: {
    sql: 'COALESCE(pe.producto_publicado, 1)',
    tipo: 'lista',
    valores: ['1', '0'],
  },
  ecommerce: { sql: 'COALESCE(pe.ecommerce, 0)', tipo: 'lista', valores: ['1', '0'] },
  creado: { sql: 'p.datec', tipo: 'fecha' },
  modificado: { sql: 'p.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoProducto = keyof typeof CAMPOS_PRODUCTO;

export interface ProductoFila {
  id: number;
  ref: string;
  nombre: string | null;
  codigoBarras: string | null;
  categorias: string | null;
  /** Categorías de proveedor ("LIC · Licores, Aseo"). */
  categoriasProveedor: string | null;
  /** Texto decimal (2 decimales). */
  precioVenta: string;
  precioSinIva: string;
  /** Texto decimal (porcentaje). */
  iva: string;
  /** Plantilla contable (define IVA y retenciones). */
  plantilla: string | null;
  costo: string | null;
  /** Texto decimal (cantidades pueden tener decimales). */
  stock: string;
  stockAlerta: string | null;
  /** 0 producto, 1 servicio. */
  tipo: number;
  enVenta: boolean;
  enCompra: boolean;
  /** Se vende en el POS (extrafield producto_publicado). */
  publicado: boolean;
  /** Se envía a la tienda en línea. */
  ecommerce: boolean;
  /** 'Y-m-d H:i:s', hora local. */
  creado: string | null;
  modificado: string | null;
}

/** Listado de productos de la aplicación web (reemplaza product/list.php). Solo lectura. */
@Injectable()
export class ListadoProductosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async consultar(
    c: ConsultaGrilla<CampoProducto>,
    entity: number,
  ): Promise<{ filas: ProductoFila[]; total: number }> {
    const where = sql`p.entity IN (0, ${entity}) AND ${condicionesGrilla(CAMPOS_PRODUCTO, c.filtros)}`;
    const orden = ordenGrilla(
      CAMPOS_PRODUCTO,
      c.orden,
      sql`p.tms DESC, p.rowid DESC`,
      'p.rowid DESC',
    );
    const [conteo, datos] = await Promise.all([
      this.db.execute(sql`SELECT COUNT(*) AS total FROM ${DESDE} WHERE ${where}`),
      this.db.execute(sql`
        SELECT p.rowid AS id, p.ref, p.label AS nombre, ${sql.raw(CODIGOS)} AS codigoBarras,
               ${sql.raw(CATEGORIAS)} AS categorias,
               ${sql.raw(CATEGORIAS_PROVEEDOR)} AS categoriasProveedor,
               CAST(p.price_ttc AS DECIMAL(24,2)) AS precioVenta,
               CAST(p.price AS DECIMAL(24,2)) AS precioSinIva,
               CAST(p.tva_tx AS DECIMAL(7,2)) AS iva, pc.ref AS plantilla,
               COALESCE(pe.producto_publicado, 1) AS publicado, COALESCE(pe.ecommerce, 0) AS ecommerce,
               CAST(p.cost_price AS DECIMAL(24,2)) AS costo,
               CAST(COALESCE(p.stock, 0) AS DECIMAL(24,2)) AS stock,
               CAST(p.seuil_stock_alerte AS DECIMAL(24,2)) AS stockAlerta,
               p.fk_product_type AS tipo, p.tosell, p.tobuy,
               DATE_FORMAT(p.datec, '%Y-%m-%d %H:%i:%s') AS creado,
               DATE_FORMAT(p.tms, '%Y-%m-%d %H:%i:%s') AS modificado
        FROM ${DESDE}
        WHERE ${where}
        ORDER BY ${orden}
        LIMIT ${c.cantidad} OFFSET ${c.desde}`),
    ]);
    const total = Number((conteo[0] as unknown as Array<{ total: unknown }>)[0]?.total ?? 0);
    const texto = (v: unknown) =>
      typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
    const filas = (datos[0] as unknown as Array<Record<string, unknown>>).map((f) => ({
      id: Number(f.id),
      ref: String(f.ref as string),
      nombre: texto(f.nombre),
      codigoBarras: texto(f.codigoBarras),
      categorias: texto(f.categorias),
      categoriasProveedor: texto(f.categoriasProveedor),
      precioVenta: texto(f.precioVenta) ?? '0.00',
      precioSinIva: texto(f.precioSinIva) ?? '0.00',
      iva: texto(f.iva) ?? '0.00',
      plantilla: texto(f.plantilla),
      costo: texto(f.costo),
      stock: texto(f.stock) ?? '0.00',
      stockAlerta: texto(f.stockAlerta),
      tipo: Number(f.tipo ?? 0),
      enVenta: Number(f.tosell) === 1,
      enCompra: Number(f.tobuy) === 1,
      publicado: Number(f.publicado) === 1,
      ecommerce: Number(f.ecommerce) === 1,
      creado: texto(f.creado),
      modificado: texto(f.modificado),
    }));
    return { filas, total };
  }
}
