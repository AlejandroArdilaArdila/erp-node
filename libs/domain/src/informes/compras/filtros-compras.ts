import { PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { FECHA, ids } from '../ventas/filtros-ventas.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
const lista = (valores: number[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

const periodoValido = (p: { fechaDesde: string; fechaHasta: string }) =>
  p.fechaDesde <= p.fechaHasta;
const MENSAJE_PERIODO = 'fechaDesde debe ser anterior o igual a fechaHasta';

/** Resumen de compras: periodo y, opcional, un proveedor. */
export const esquemaParametrosResumenCompras = z
  .object({
    /** 'Y-m-d', ambos incluidos. */
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    /** Solo este proveedor (id del tercero). */
    tercero: z.number().int().positive().optional(),
  })
  .strict()
  .refine(periodoValido, MENSAJE_PERIODO);
export type ParametrosResumenCompras = z.infer<typeof esquemaParametrosResumenCompras>;

/** Compras por proveedor: periodo, proveedor y categorías de producto y de proveedor. */
export const esquemaParametrosComprasProveedor = z
  .object({
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    tercero: z.number().int().positive().optional(),
    /** Categorías de producto (el producto está en alguna). */
    categorias: ids,
    /** Categorías de proveedor (el proveedor está en alguna). */
    categoriasProveedor: ids,
  })
  .strict()
  .refine(periodoValido, MENSAJE_PERIODO);
export type ParametrosComprasProveedor = z.infer<typeof esquemaParametrosComprasProveedor>;

/** Tipo de proveedor (extrafields asociado / accionista del tercero). */
export const TIPOS_PROVEEDOR = ['asociado', 'accionista', 'asociado_accionista'] as const;
export type TipoProveedor = (typeof TIPOS_PROVEEDOR)[number];

const anio = z.number().int().min(1900).max(2999);

/** Compras mensuales por proveedor: año, categorías, tipo de proveedor y centros de costo. */
export const esquemaParametrosComprasMensuales = z
  .object({
    anio,
    categorias: ids,
    tipoProveedor: z.enum(TIPOS_PROVEEDOR).nullable().optional(),
    /** Centros de costo (solo si MAIN_INFO_COSTCENTER está activo). */
    centrosCosto: ids,
  })
  .strict();
export type ParametrosComprasMensuales = z.infer<typeof esquemaParametrosComprasMensuales>;

/** Comparativo de compras año vs año. */
export const esquemaParametrosComparativoCompras = z
  .object({
    /** Filas por producto comprado o por proveedor. */
    modo: z.enum(['producto', 'proveedor']).default('producto'),
    /** Suma de cantidades o de montos (total con IVA de la línea). */
    metrica: z.enum(['cantidad', 'monto']).default('cantidad'),
    anios: z.array(anio).min(1).max(10),
    meses: z.array(z.number().int().min(1).max(12)).min(1).max(12),
    categorias: ids,
    tipoProveedor: z.enum(TIPOS_PROVEEDOR).nullable().optional(),
  })
  .strict();
export type ParametrosComparativoCompras = z.infer<typeof esquemaParametrosComparativoCompras>;

/** Constantes de Dolibarr que leen los informes de compras. */
export const CONSTANTES_COMPRAS = [
  'INFORMES_OCULTAR_DESCODIFICADOS',
  'MAIN_INFO_COSTCENTER',
  'INTEGROS_ALMACENES_PADRES_SUCURSALES',
  'INFORMES_COMPRAS_MARGEN_PRECIO',
  'INFORMES_COMPRAS_MARGEN_TIPO',
  'PRECIOS_TIPO_MARGEN',
] as const;

/** Configuración de los informes de compras (constantes y columnas existentes). */
export interface OpcionesCompras {
  /** INFORMES_OCULTAR_DESCODIFICADOS: sin los productos que no son de venta ni de compra. */
  ocultarDescodificados: boolean;
  /** MAIN_INFO_COSTCENTER = 1. */
  centroCostoActivo: boolean;
  /** INTEGROS_ALMACENES_PADRES_SUCURSALES = 1: la columna almacén muestra el padre (sucursal). */
  almacenPorPadre: boolean;
  /** Existe llx_facture_fourn_extrafields.fk_almacen_compra. */
  columnaAlmacenCompra: boolean;
  /** Columnas existentes de llx_facture_fourn_det_extrafields (impuestos especiales). */
  columnasLineaCompra: ReadonlySet<string>;
}

/**
 * Condición (sin AND) que deja por fuera las notas crédito de facturas de compra abandonadas
 * (informesNoNCAbandonadas($alias, 'compra')).
 */
export const noNcAbandonadasCompra = (f = 'f'): SQL =>
  sql.raw(
    `NOT (${f}.type = 2 AND COALESCE(${f}.fk_facture_source, 0) IN (SELECT nc_ab.rowid FROM ${P}facture_fourn nc_ab WHERE nc_ab.fk_statut = 3))`,
  );

/**
 * Sin los productos excluidos de los informes y, si así está configurado, sin los descodificados
 * (getProductosExcluidosIds + informesProductosDescodificadosIds). NOT EXISTS en lugar de la lista
 * de ids: mismo resultado, una sola consulta.
 */
export function condicionProductosCompras(columna: string, o: OpcionesCompras): SQL {
  const col = sql.raw(columna);
  return sql`AND NOT EXISTS (SELECT 1 FROM ${t('informes_productos_servicios_excluidos')} pex
      WHERE pex.fk_product = ${col})
    ${
      o.ocultarDescodificados
        ? sql`AND NOT EXISTS (SELECT 1 FROM ${t('product')} pdesc
            WHERE pdesc.rowid = ${col} AND pdesc.tosell = 0 AND pdesc.tobuy = 0)`
        : sql``
    }`;
}

/** Producto en alguna de las categorías (EXISTS: no repite filas). */
export const condicionCategoriasProducto = (categorias: number[], columna: string): SQL =>
  categorias.length
    ? sql`AND EXISTS (SELECT 1 FROM ${t('categorie_product')} cpp
          WHERE cpp.fk_product = ${sql.raw(columna)} AND cpp.fk_categorie IN (${lista(categorias)}))`
    : sql``;

/** Proveedor en alguna de las categorías de proveedor. */
export const condicionCategoriasProveedor = (categorias: number[], s = 's'): SQL =>
  categorias.length
    ? sql`AND EXISTS (SELECT 1 FROM ${t('categorie_fournisseur')} cpv
          WHERE cpv.fk_soc = ${sql.raw(s)}.rowid AND cpv.fk_categorie IN (${lista(categorias)}))`
    : sql``;

/**
 * Tipo de proveedor sobre el extrafield `se` del tercero. Corrige Dolibarr: Compras mensuales
 * pegaba en el SQL el nombre de la columna que mandaba el navegador (`se.{$tipo_proveedor} = 1`,
 * inyección SQL); aquí solo los tres valores conocidos.
 */
export function condicionTipoProveedor(tipo: TipoProveedor | null | undefined, se = 'se'): SQL {
  if (!tipo) return sql``;
  const a = sql.raw(se);
  if (tipo === 'asociado') return sql`AND ${a}.asociado = 1`;
  if (tipo === 'accionista') return sql`AND ${a}.accionista = 1`;
  return sql`AND ${a}.asociado = 1 AND ${a}.accionista = 1`;
}

/**
 * Facturas de compra del centro de costo del almacén donde entró la mercancía
 * (sqlCondCentroCostoAlmacen con tipo 'compra'): el extrafield fk_almacen_compra (si existe la
 * columna), los movimientos de stock de la factura o los del pedido a proveedor ligado. El centro
 * de costo es el del almacén o, si no tiene, el del padre. Vacío si los centros de costo no están
 * activos o no se eligió ninguno.
 */
export function condicionCentroCostoCompra(centros: number[], o: OpcionesCompras, f = 'f'): SQL {
  if (!o.centroCostoActivo || !centros.length) return sql``;
  const alias = sql.raw(f);
  const almacenes = sql`SELECT ecc.rowid FROM ${t('entrepot')} ecc
      LEFT JOIN ${t('entrepot_extrafields')} eecc ON eecc.fk_object = ecc.rowid
      LEFT JOIN ${t('entrepot_extrafields')} epcc ON epcc.fk_object = ecc.fk_parent
      WHERE COALESCE(NULLIF(eecc.fk_centro_costos, 0), epcc.fk_centro_costos) IN (${lista(centros)})`;
  const porExtrafield = o.columnaAlmacenCompra
    ? sql`${alias}.rowid IN (SELECT fecc.fk_object FROM ${t('facture_fourn_extrafields')} fecc
        WHERE fecc.fk_almacen_compra IN (${almacenes})) OR `
    : sql``;
  return sql`AND (${porExtrafield}${alias}.rowid IN (SELECT smcc.fk_origin FROM ${t('stock_mouvement')} smcc
      WHERE smcc.origintype = 'invoice_supplier' AND smcc.fk_entrepot IN (${almacenes}))
    OR ${alias}.rowid IN (SELECT elcc.fk_target FROM ${t('element_element')} elcc
      WHERE elcc.sourcetype = 'order_supplier' AND elcc.targettype = 'invoice_supplier'
      AND elcc.fk_source IN (SELECT smcc2.fk_origin FROM ${t('stock_mouvement')} smcc2
        WHERE smcc2.origintype = 'order_supplier' AND smcc2.fk_entrepot IN (${almacenes}))))`;
}

/**
 * Total de una factura de compra con el signo del documento: las notas crédito (type 2) restan
 * aunque su total esté guardado positivo (el signo guardado no es consistente entre facturas).
 */
export const totalConSigno = (f = 'f') =>
  `(CASE WHEN ${f}.type = 2 THEN -ABS(${f}.total_ttc) ELSE ABS(${f}.total_ttc) END)`;

/** Impuestos al consumo de la línea de compra (alias `fde`), solo con las columnas que existan. */
export function impuestosLineaCompraSql(existentes: ReadonlySet<string>, fde = 'fde'): string {
  const campos = ['icui', 'ibua', 'icl', 'adv', 'otros_impuestos', 'impuesto_consumo'].filter((c) =>
    existentes.has(c),
  );
  return campos.length ? campos.map((c) => `COALESCE(${fde}.${c}, 0)`).join(' + ') : '0';
}

export const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
] as const;

/** Texto de un valor de MySQL (DECIMAL llega como string). */
export const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
export const n = (v: unknown) => Number(v ?? 0);
