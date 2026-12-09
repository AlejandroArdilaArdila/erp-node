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
import { type SQL, sql } from 'drizzle-orm';
import {
  type ColumnasCosto,
  costoVistaSql,
  type FuenteCosto,
  joinsCostoSql,
  margenPctSql,
  type TipoMargen,
} from '../costos/costos-sql.js';
import {
  condicionProductosInventario,
  type OpcionesInventario,
  siNo,
} from './filtros-inventario.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Columnas de la grilla, sobre las filas ya agrupadas `x` (producto × almacén × lote). */
export const CAMPOS_INVENTARIO = {
  ref: { sql: 'x.ref', tipo: 'texto' },
  codigosBarras: { sql: 'x.barcodes', tipo: 'texto' },
  nombre: { sql: 'x.label', tipo: 'texto' },
  categoriaProveedor: { sql: 'x.categoria_proveedor', tipo: 'texto' },
  almacen: { sql: 'x.almacen', tipo: 'texto' },
  lote: { sql: 'x.lote', tipo: 'texto' },
  stock: { sql: 'x.stock', tipo: 'numero' },
  costoUnitario: { sql: 'x.costo_unitario', tipo: 'numero' },
  precioVentaIva: { sql: 'x.precio_venta_iva', tipo: 'numero' },
  salidas: { sql: 'x.salidas', tipo: 'numero' },
  entradas: { sql: 'x.entradas', tipo: 'numero' },
  costoTotal: { sql: 'x.costo_total', tipo: 'numero' },
  margen: { sql: 'x.margen', tipo: 'numero' },
  enVenta: { sql: 'x.en_venta', tipo: 'lista', valores: ['Sí', 'No'] },
  enCompra: { sql: 'x.en_compra', tipo: 'lista', valores: ['Sí', 'No'] },
} satisfies Record<string, CampoGrilla>;
export type CampoInventario = keyof typeof CAMPOS_INVENTARIO;

/** Configuración del informe (constantes INFORMES_INVENTARIO_* y comunes). */
export interface OpcionesInformeInventario extends OpcionesInventario {
  fuente: Exclude<FuenteCosto, 'venta'>;
  /** INFORMES_INVENTARIO_COSTO_IVA = 'con': costo unitario y total con el IVA de la ficha. */
  conIva: boolean;
  tipoMargen: TipoMargen;
  /** INFORMES_INVENTARIO_ALMACENES: 'todos' (cada producto en cada almacén) o 'suyos'. */
  almacenes: 'todos' | 'suyos';
  /** INTEGROS_ALMACENES_PADRES_SUCURSALES: los padres con hijos activos no se listan. */
  padresSucursales: boolean;
  columnas: ColumnasCosto;
}

export interface FiltrosInventario {
  /** Categorías de producto (el producto está en alguna). */
  categorias: number[];
  /** Selector de productos. */
  productos: number[];
}

export interface InventarioFila {
  idProducto: number;
  ref: string;
  nombre: string | null;
  codigosBarras: string[];
  /** Subcategorías de la categoría "PROVEEDOR(ES)" en que está el producto, separadas por coma. */
  categoriaProveedor: string | null;
  idAlmacen: number;
  almacen: string | null;
  lote: string | null;
  entradas: string;
  salidas: string;
  stock: string;
  /** Sin IVA, o con el IVA de la ficha si así está configurado (el margen siempre sin IVA). */
  costoUnitario: string;
  costoTotal: string;
  precioVentaIva: string;
  /** Margen % con la fórmula de la empresa; null sin precio o sin costo. */
  margen: string | null;
  enVenta: 'Sí' | 'No';
  enCompra: 'Sí' | 'No';
}

export interface TotalesInventario {
  precioVentaIva: string;
  costoUnitario: string;
  costoTotal: string;
}

/** Lista fija de ids enteros (ya validados) para un `IN (...)`. */
function enIds(ids: number[]): string {
  if (!ids.every((id) => Number.isInteger(id) && id > 0)) throw new Error('ids inválidos');
  return ids.join(', ');
}

/** Búsqueda de productos del selector del informe. */
export interface CondicionBusqueda {
  /** Condición sobre CONCAT_WS(' ', p.ref, p.label, p.barcode), con separadores Y/O. */
  texto: SQL;
  /** Texto completo para buscar en los códigos de barras. */
  codigoBarras: string;
}

/**
 * Informe "Inventario" (solo lectura): existencias por producto, almacén y lote, con entradas,
 * salidas, costo según la fuente configurada, precio de venta y margen. Igual que custom/informes
 * InventarioApi::getListInventario (versión instalada).
 *
 * Corrige el original:
 *  - productos repetidos: los movimientos sin lote se guardan con lote '' o NULL y el original los
 *    agrupaba por separado, así que un producto sin lotes salía dos veces (entradas en una fila y
 *    salidas en la otra). El conteo sí agrupaba bien, así que la grilla nunca mostraba las últimas
 *    filas, y los totales sumaban dos veces el costo de esos productos. Aquí, sin lote, se suman
 *    todos los movimientos del producto en el almacén; con lote, solo los de ese lote.
 *  - no filtraba la entidad de productos ni de almacenes;
 *  - los totales solo llegaban en la primera página. Aquí una sola consulta da la página, el
 *    total y los totales.
 */
@Injectable()
export class InventarioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Almacenes que lista el informe: los activos de la entidad, sin las "sucursales" (padres de
   * primer nivel con algún hijo activo) cuando están activos los padres sucursales
   * (integrosGetEstructuraAlmacenes).
   */
  private async almacenesInventario(entity: number, padresSucursales: boolean): Promise<number[]> {
    const r = await this.filas(sql`SELECT e.rowid FROM ${t('entrepot')} e
      WHERE e.entity = ${entity} AND e.statut <> 0
      ${
        padresSucursales
          ? sql`AND NOT (COALESCE(e.fk_parent, 0) <= 0 AND EXISTS (
              SELECT 1 FROM ${t('entrepot')} h
              WHERE h.fk_parent = e.rowid AND h.statut <> 0 AND h.entity = ${entity}))`
          : sql``
      }`);
    return r.map((f) => n(f.rowid));
  }

  /** Categoría de productos "PROVEEDOR" o "PROVEEDORES" de primer nivel (0 si no existe). */
  private async categoriaProveedor(entity: number): Promise<number> {
    const r = await this.filas(sql`SELECT rowid FROM ${t('categorie')}
      WHERE type = 0 AND COALESCE(fk_parent, 0) = 0 AND UPPER(TRIM(label)) IN ('PROVEEDOR', 'PROVEEDORES')
        AND entity = ${entity}
      ORDER BY rowid LIMIT 1`);
    return r[0] ? n(r[0].rowid) : 0;
  }

  async consultar(
    c: ConsultaGrilla<CampoInventario>,
    entity: number,
    f: FiltrosInventario,
    o: OpcionesInformeInventario,
  ): Promise<{ filas: InventarioFila[]; total: number; totales: TotalesInventario }> {
    const [almacenes, catProveedor] = await Promise.all([
      this.almacenesInventario(entity, o.padresSucursales),
      this.categoriaProveedor(entity),
    ]);

    // Productos a los que se limitan las tablas derivadas (movimientos, costo, códigos de barras,
    // proveedor): no cambia el resultado, solo evita calcular filas que luego se descartan.
    const productos = f.productos.length
      ? `IN (${enIds(f.productos)})`
      : f.categorias.length
        ? `IN (SELECT cpf.fk_product FROM ${P}categorie_product cpf WHERE cpf.fk_categorie IN (${enIds(f.categorias)}))`
        : '';
    const donde = (col: string, y = 'WHERE') => (productos ? `${y} ${col} ${productos}` : '');

    const stock = 'COALESCE(pb2.qty, ps.reel, 0)';
    const costoSinIva = 'COALESCE(cprod.costo, 0)';
    const costo = costoVistaSql(costoSinIva, o.conIva, 'p.tva_tx');
    const margen = margenPctSql('NULLIF(p.price, 0)', `NULLIF(${costoSinIva}, 0)`, o.tipoMargen);

    // Una fila por producto y almacén (y lote, atado al almacén por llx_product_batch). 'todos':
    // cada producto en cada almacén del informe más cualquier otro donde tenga existencias;
    // 'suyos': solo donde tiene existencias, ha tenido movimientos o es su almacén predeterminado.
    const base =
      o.almacenes === 'suyos'
        ? sql`FROM ${t('product')} p
          INNER JOIN (
            SELECT fk_product, fk_entrepot FROM ${t('product_stock')} ${sql.raw(donde('fk_product'))}
            UNION
            SELECT fk_product, fk_entrepot FROM ${t('stock_mouvement')} ${sql.raw(donde('fk_product'))} GROUP BY fk_product, fk_entrepot
            UNION
            SELECT rowid AS fk_product, fk_default_warehouse AS fk_entrepot FROM ${t('product')}
            WHERE fk_default_warehouse > 0 ${sql.raw(donde('rowid', 'AND'))}
          ) AS pa ON pa.fk_product = p.rowid
          INNER JOIN ${t('entrepot')} e ON e.rowid = pa.fk_entrepot`
        : sql`FROM ${t('product')} p
          CROSS JOIN ${t('entrepot')} e`;

    const agrupada = sql`SELECT p.rowid AS id_producto, p.ref, bc.barcodes, p.label,
          cprov.categorias AS categoria_proveedor, e.rowid AS id_almacen, e.ref AS almacen,
          pl.batch AS lote,
          COALESCE(IF(pl.batch IS NULL, mvt.total_entradas, mvl.total_entradas), 0) AS entradas,
          COALESCE(IF(pl.batch IS NULL, mvt.total_salidas, mvl.total_salidas), 0) AS salidas,
          ${sql.raw(stock)} AS stock, ${sql.raw(costo)} AS costo_unitario,
          (${sql.raw(costo)} * ${sql.raw(stock)}) AS costo_total,
          p.price_ttc AS precio_venta_iva, ${sql.raw(margen)} AS margen,
          ${sql.raw(siNo('p.tosell'))} AS en_venta, ${sql.raw(siNo('p.tobuy'))} AS en_compra
        ${base}
        LEFT JOIN ${t('product_stock')} ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = e.rowid
        LEFT JOIN ${t('product_batch')} pb2 ON pb2.fk_product_stock = ps.rowid
        LEFT JOIN ${t('product_lot')} pl ON pl.fk_product = p.rowid AND pl.batch = pb2.batch
        LEFT JOIN (
          SELECT sm.fk_product, sm.fk_entrepot,
                 SUM(CASE WHEN sm.value > 0 THEN sm.value ELSE 0 END) AS total_entradas,
                 SUM(CASE WHEN sm.value < 0 THEN ABS(sm.value) ELSE 0 END) AS total_salidas
          FROM ${t('stock_mouvement')} sm ${sql.raw(donde('sm.fk_product'))}
          GROUP BY sm.fk_product, sm.fk_entrepot
        ) AS mvt ON mvt.fk_product = p.rowid AND mvt.fk_entrepot = e.rowid
        LEFT JOIN (
          SELECT sm.fk_product, sm.fk_entrepot, sm.batch,
                 SUM(CASE WHEN sm.value > 0 THEN sm.value ELSE 0 END) AS total_entradas,
                 SUM(CASE WHEN sm.value < 0 THEN ABS(sm.value) ELSE 0 END) AS total_salidas
          FROM ${t('stock_mouvement')} sm
          WHERE sm.batch IS NOT NULL AND sm.batch <> '' ${sql.raw(donde('sm.fk_product', 'AND'))}
          GROUP BY sm.fk_product, sm.fk_entrepot, sm.batch
        ) AS mvl ON pl.batch IS NOT NULL AND mvl.fk_product = p.rowid AND mvl.fk_entrepot = e.rowid
                AND mvl.batch = pl.batch
        LEFT JOIN (
          SELECT pb.fk_product, GROUP_CONCAT(DISTINCT pb.barcode ORDER BY pb.barcode SEPARATOR '|') AS barcodes
          FROM ${t('product_barcode')} pb ${sql.raw(donde('pb.fk_product'))}
          GROUP BY pb.fk_product
        ) AS bc ON bc.fk_product = p.rowid
        ${sql.raw(joinsCostoSql('p', o.fuente, o.columnas, productos))}
        LEFT JOIN (
          SELECT cpp.fk_product, GROUP_CONCAT(DISTINCT cpc.label ORDER BY cpc.label SEPARATOR ', ') AS categorias
          FROM ${t('categorie_product')} cpp
          INNER JOIN ${t('categorie')} cpc ON cpc.rowid = cpp.fk_categorie
          WHERE cpc.fk_parent = ${catProveedor} ${sql.raw(donde('cpp.fk_product', 'AND'))}
          GROUP BY cpp.fk_product
        ) AS cprov ON cprov.fk_product = p.rowid
        WHERE p.entity = ${entity} AND e.entity = ${entity}
          ${condicionProductosInventario(o)}
          ${
            almacenes.length
              ? sql`AND (e.rowid IN (${sql.raw(enIds(almacenes))}) OR ps.reel <> 0)`
              : sql`AND ps.rowid IS NOT NULL`
          }
          ${f.productos.length ? sql`AND p.rowid IN (${sql.raw(enIds(f.productos))})` : sql``}
          ${
            f.categorias.length
              ? sql`AND EXISTS (SELECT 1 FROM ${t('categorie_product')} cp
                      WHERE cp.fk_product = p.rowid AND cp.fk_categorie IN (${sql.raw(enIds(f.categorias))}))`
              : sql``
          }
        GROUP BY p.rowid, p.ref, p.label, e.rowid, e.ref, ps.reel, pb2.qty, pl.batch,
                 cprod.costo, p.price, p.price_ttc, p.tva_tx, p.tosell, p.tobuy, bc.barcodes,
                 cprov.categorias, mvt.total_entradas, mvt.total_salidas, mvl.total_entradas,
                 mvl.total_salidas`;

    const filtros = condicionesGrilla(CAMPOS_INVENTARIO, c.filtros);
    const desempate = 'x.ref ASC, x.almacen ASC, x.lote ASC, x.id_producto ASC, x.id_almacen ASC';
    const totales = sql`CAST(SUM(x.precio_venta_iva) OVER () AS DECIMAL(24,2)) AS tot_precio,
          CAST(SUM(x.costo_unitario) OVER () AS DECIMAL(24,2)) AS tot_costo_unitario,
          CAST(SUM(x.costo_total) OVER () AS DECIMAL(24,2)) AS tot_costo_total`;
    const pagina = await this.filas(
      sql`SELECT x.id_producto, x.ref, x.barcodes, x.label, x.categoria_proveedor, x.id_almacen,
            x.almacen, x.lote, x.en_venta, x.en_compra,
            CAST(x.entradas AS DECIMAL(24,4)) AS entradas_d,
            CAST(x.salidas AS DECIMAL(24,4)) AS salidas_d,
            CAST(x.stock AS DECIMAL(24,4)) AS stock_d,
            CAST(x.costo_unitario AS DECIMAL(24,4)) AS costo_unitario_d,
            CAST(x.costo_total AS DECIMAL(24,2)) AS costo_total_d,
            CAST(x.precio_venta_iva AS DECIMAL(24,4)) AS precio_d,
            CAST(x.margen AS DECIMAL(24,2)) AS margen_d,
            COUNT(*) OVER () AS cnt, ${totales}
          FROM (${agrupada}) x
          WHERE ${filtros}
          ORDER BY ${ordenGrilla(CAMPOS_INVENTARIO, c.orden, sql.raw(desempate), desempate)}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    // Página vacía (más allá del final): el total y los totales salen de la misma consulta sin paginar.
    const resumen =
      pagina[0] ??
      (
        await this.filas(
          sql`SELECT COUNT(*) AS cnt,
                CAST(COALESCE(SUM(x.precio_venta_iva), 0) AS DECIMAL(24,2)) AS tot_precio,
                CAST(COALESCE(SUM(x.costo_unitario), 0) AS DECIMAL(24,2)) AS tot_costo_unitario,
                CAST(COALESCE(SUM(x.costo_total), 0) AS DECIMAL(24,2)) AS tot_costo_total
              FROM (${agrupada}) x WHERE ${filtros}`,
        )
      )[0];
    return {
      total: n(resumen?.cnt),
      totales: {
        precioVentaIva: texto(resumen?.tot_precio) ?? '0.00',
        costoUnitario: texto(resumen?.tot_costo_unitario) ?? '0.00',
        costoTotal: texto(resumen?.tot_costo_total) ?? '0.00',
      },
      filas: pagina.map((x) => ({
        idProducto: n(x.id_producto),
        ref: texto(x.ref) ?? '',
        nombre: texto(x.label),
        codigosBarras: texto(x.barcodes)?.split('|') ?? [],
        categoriaProveedor: texto(x.categoria_proveedor),
        idAlmacen: n(x.id_almacen),
        almacen: texto(x.almacen),
        lote: texto(x.lote),
        entradas: texto(x.entradas_d) ?? '0.0000',
        salidas: texto(x.salidas_d) ?? '0.0000',
        stock: texto(x.stock_d) ?? '0.0000',
        costoUnitario: texto(x.costo_unitario_d) ?? '0.0000',
        costoTotal: texto(x.costo_total_d) ?? '0.00',
        precioVentaIva: texto(x.precio_d) ?? '0.0000',
        margen: texto(x.margen_d),
        enVenta: texto(x.en_venta) === 'Sí' ? 'Sí' : 'No',
        enCompra: texto(x.en_compra) === 'Sí' ? 'Sí' : 'No',
      })),
    };
  }

  /**
   * Selector de productos del informe: ref, nombre o código de barras (los de
   * llx_product_barcode); hasta 50, por nombre (InventarioApi::productosInventario).
   */
  async buscarProductos(
    entity: number,
    stockDeServicios: boolean,
    busqueda: CondicionBusqueda | null,
  ): Promise<Array<{ id: number; texto: string | null }>> {
    const r = await this.filas(sql`SELECT p.rowid AS id, CONCAT(p.ref, ' - ', p.label) AS texto
      FROM ${t('product')} p
      WHERE p.entity = ${entity}
        ${stockDeServicios ? sql`` : sql`AND p.fk_product_type = 0`}
        ${
          busqueda
            ? sql`AND (${busqueda.texto} OR EXISTS (
                SELECT 1 FROM ${t('product_barcode')} pbq
                WHERE pbq.fk_product = p.rowid AND pbq.barcode LIKE ${busqueda.codigoBarras}))`
            : sql``
        }
      ORDER BY p.label ASC, p.rowid ASC
      LIMIT 50`);
    return r.map((f) => ({ id: n(f.id), texto: texto(f.texto) }));
  }
}
