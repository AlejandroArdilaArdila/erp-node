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
import { margenPctSql, type TipoMargen } from '../costos/costos-sql.js';
import {
  condicionCategoriasProducto,
  condicionCategoriasProveedor,
  condicionProductosCompras,
  n,
  noNcAbandonadasCompra,
  type OpcionesCompras,
  type ParametrosComprasProveedor,
  impuestosLineaCompraSql,
  texto,
} from './filtros-compras.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;

/** Columnas de la grilla: las de la subconsulta `t` (una fila por proveedor × producto × factura). */
export const CAMPOS_COMPRAS_PROVEEDOR = {
  proveedor: { sql: 't.proveedor', tipo: 'texto' },
  nit: { sql: 't.nit', tipo: 'texto' },
  referencia: { sql: 't.referencia', tipo: 'texto' },
  producto: { sql: 't.producto', tipo: 'texto' },
  refFactura: { sql: 't.ref_factura', tipo: 'texto' },
  refProveedor: { sql: 't.ref_proveedor', tipo: 'texto' },
  fechaCompra: { sql: 't.fecha_compra', tipo: 'fecha' },
  cantCompra: { sql: 't.cant_compra', tipo: 'numero' },
  compraBruta: { sql: 't.compra_bruta', tipo: 'numero' },
  descuento: { sql: 't.descuento', tipo: 'numero' },
  compraNeta: { sql: 't.compra_neta', tipo: 'numero' },
  iva: { sql: 't.iva', tipo: 'numero' },
  total: { sql: 't.total', tipo: 'numero' },
  almacen: { sql: 't.almacen', tipo: 'texto' },
  centroCosto: { sql: 't.centro_costo', tipo: 'texto' },
  precioVenta: { sql: 't.precio_venta', tipo: 'numero' },
  margen: { sql: 't.margen', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoComprasProveedor = keyof typeof CAMPOS_COMPRAS_PROVEEDOR;

/** Precio de venta contra el que se calcula el margen (INFORMES_COMPRAS_MARGEN_PRECIO). */
export type PrecioMargenCompras = 'ficha' | 'ultima_venta';

export interface ConfigMargenCompras {
  precio: PrecioMargenCompras;
  /** 'valor': margen en pesos por la cantidad comprada; 'pct': % con la fórmula de la empresa. */
  tipo: 'valor' | 'pct';
  /** PRECIOS_TIPO_MARGEN (fórmula del %). */
  tipoMargen: TipoMargen;
}

export interface CompraProveedorFila {
  idTercero: number;
  nit: string | null;
  proveedor: string | null;
  idProducto: number;
  referencia: string | null;
  producto: string | null;
  servicio: boolean;
  idFactura: number;
  refFactura: string | null;
  refProveedor: string | null;
  /** 'Y-m-d'. */
  fechaCompra: string | null;
  /** Textos decimales; las notas crédito van en negativo. Cantidad y descuento con 4 decimales. */
  cantCompra: string;
  compraBruta: string;
  /** Promedio del % de descuento de las líneas. */
  descuento: string;
  /** Sin IVA, con los impuestos al consumo (ICUI, IBUA, ICL, ADV, consumo, otros). */
  compraNeta: string;
  iva: string;
  total: string;
  almacen: string | null;
  /** null si los centros de costo no están activos o el almacén no tiene. */
  centroCosto: string | null;
  /** Sin IVA. */
  precioVenta: string | null;
  /** En pesos o en % según la configuración; null = no aplica ("—"). */
  margen: string | null;
}

export interface TotalesComprasProveedor {
  compraBruta: string;
  compraNeta: string;
  iva: string;
  total: string;
}

const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(24,2))`;
const D4 = (e: string) => `CAST(ROUND(${e}, 4) AS DECIMAL(24,4))`;
const SIGNO = 'CASE WHEN f.type = 2 THEN -1 ELSE 1 END';

/**
 * Almacén de la factura de compra tal como quedó guardado: el extrafield fk_almacen_compra o, si
 * no se diligenció, el del movimiento de inventario de la factura (joinsUbicacion). El primer
 * movimiento por rowid (el original tomaba uno cualquiera con LIMIT 1 sin ORDER BY).
 */
function joinsUbicacion(o: OpcionesCompras): SQL {
  const extra = o.columnaAlmacenCompra ? 'NULLIF(ffe_u.fk_almacen_compra, 0),' : '';
  return sql.raw(`LEFT JOIN ${P}facture_fourn_extrafields ffe_u ON ffe_u.fk_object = f.rowid
    LEFT JOIN ${P}entrepot e_u ON e_u.rowid = COALESCE(${extra}
        (SELECT sm_u.fk_entrepot FROM ${P}stock_mouvement sm_u
          WHERE sm_u.origintype = 'invoice_supplier' AND sm_u.fk_origin = f.rowid
          ORDER BY sm_u.rowid LIMIT 1))
    LEFT JOIN ${P}entrepot e_up ON e_up.rowid = NULLIF(e_u.fk_parent, 0)
    LEFT JOIN ${P}entrepot_extrafields eef_u ON eef_u.fk_object = e_u.rowid
    LEFT JOIN ${P}entrepot_extrafields epf_u ON epf_u.fk_object = e_up.rowid
    LEFT JOIN ${P}integros_centros_costos cc_u
      ON cc_u.rowid = COALESCE(NULLIF(eef_u.fk_centro_costos, 0), epf_u.fk_centro_costos)`);
}

/** Precio de venta sin IVA: el de la ficha o el de la última venta validada del producto. */
function precioVentaSql(precio: PrecioMargenCompras): string {
  if (precio !== 'ultima_venta') return 'p.price';
  return `COALESCE((SELECT fdv.total_ht / NULLIF(fdv.qty, 0)
      FROM ${P}facturedet fdv INNER JOIN ${P}facture fv ON fv.rowid = fdv.fk_facture
      WHERE fdv.fk_product = p.rowid AND fv.fk_statut IN (1, 2) AND fv.type = 0 AND fdv.qty > 0
      ORDER BY fv.datef DESC, fdv.rowid DESC LIMIT 1), p.price)`;
}

/**
 * Informe "Compras por proveedor" (solo lectura): una fila por proveedor × producto × factura con
 * cantidad, compra bruta, descuento, compra neta, IVA, total, almacén, centro de costo, precio de
 * venta y margen. Igual que custom/informes ComprasProveedorApi::_getComprasProveedorData.
 *
 * Corrige Dolibarr: no filtraba por entidad (ahora la del usuario); montos como DECIMAL; el día
 * final del periodo con rango de fechas (no `<= 'Y-m-d 23:59:59'`).
 */
@Injectable()
export class ComprasProveedorRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoComprasProveedor>,
    entity: number,
    p: ParametrosComprasProveedor,
    o: OpcionesCompras,
    m: ConfigMargenCompras,
  ): Promise<{
    filas: CompraProveedorFila[];
    total: number;
    totales: TotalesComprasProveedor;
  }> {
    const impuestos = impuestosLineaCompraSql(o.columnasLineaCompra);
    const almacen = o.almacenPorPadre ? 'COALESCE(e_up.ref, e_u.ref)' : 'e_u.ref';
    const centro = o.centroCostoActivo ? 'cc_u.titulo' : 'NULL';
    const lineas = sql`SELECT s.rowid AS id_tercero, s.siren AS nit, s.nom AS proveedor,
          p.ref AS referencia, p.rowid AS id_producto, p.label AS producto, p.fk_product_type,
          f.rowid AS id_factura, f.ref AS ref_factura, f.ref_supplier AS ref_proveedor,
          f.datef AS fecha_compra,
          ${sql.raw(`${SIGNO} * ABS(SUM(fd.qty))`)} AS cant_compra,
          ${sql.raw(`${SIGNO} * ABS(SUM(fd.pu_ht * fd.qty))`)} AS compra_bruta,
          AVG(fd.remise_percent) AS descuento,
          ${sql.raw(`${SIGNO} * ABS(SUM(fd.total_ht + ${impuestos}))`)} AS compra_neta,
          ${sql.raw(`${SIGNO} * ABS(SUM(fd.tva))`)} AS iva,
          ${sql.raw(`${SIGNO} * ABS(SUM(fd.total_ttc))`)} AS total,
          ${sql.raw(`MAX(${almacen})`)} AS almacen,
          ${sql.raw(`MAX(${centro})`)} AS centro_costo,
          ${sql.raw(`MAX(${precioVentaSql(m.precio)})`)} AS precio_venta
        FROM ${t('facture_fourn_det')} fd
        JOIN ${t('product')} p ON p.rowid = fd.fk_product
        JOIN ${t('facture_fourn')} f ON f.rowid = fd.fk_facture_fourn
        JOIN ${t('societe')} s ON s.rowid = f.fk_soc
        LEFT JOIN ${t('facture_fourn_det_extrafields')} fde ON fde.fk_object = fd.rowid
        ${joinsUbicacion(o)}
        WHERE f.fk_statut IN (1, 2) AND ${noNcAbandonadasCompra('f')} AND s.fournisseur = 1
          AND f.entity = ${entity}
          ${condicionProductosCompras('fd.fk_product', o)}
          AND f.datef >= CAST(${p.fechaDesde} AS DATE)
          AND f.datef < DATE_ADD(CAST(${p.fechaHasta} AS DATE), INTERVAL 1 DAY)
          ${p.tercero ? sql`AND f.fk_soc = ${p.tercero}` : sql``}
          ${condicionCategoriasProducto(p.categorias, 'p.rowid')}
          ${condicionCategoriasProveedor(p.categoriasProveedor, 's')}
        GROUP BY s.rowid, p.rowid, f.rowid`;
    // Margen: precio de venta contra el costo unitario neto de esta compra (compra neta / cantidad).
    const costoUnit = '(l.compra_neta / NULLIF(l.cant_compra, 0))';
    const margen =
      m.tipo === 'valor'
        ? `ROUND((l.precio_venta - ${costoUnit}) * l.cant_compra, 2)`
        : margenPctSql('NULLIF(l.precio_venta, 0)', costoUnit, m.tipoMargen);
    const desde = sql`FROM (SELECT l.*, ${sql.raw(margen)} AS margen FROM (${lineas}) l) t
        WHERE ${condicionesGrilla(CAMPOS_COMPRAS_PROVEEDOR, c.filtros)}`;
    const sumas = (sobre: string) =>
      sql.raw(`${D2(`SUM(t.compra_bruta)${sobre}`)} AS sum_bruta,
        ${D2(`SUM(t.compra_neta)${sobre}`)} AS sum_neta,
        ${D2(`SUM(t.iva)${sobre}`)} AS sum_iva,
        ${D2(`SUM(t.total)${sobre}`)} AS sum_total`);
    const pagina = await this.filas(
      sql`SELECT t.id_tercero, t.nit, t.proveedor, t.id_producto, t.referencia, t.producto,
            t.fk_product_type, t.id_factura, t.ref_factura, t.ref_proveedor,
            DATE_FORMAT(t.fecha_compra, '%Y-%m-%d') AS fecha,
            ${sql.raw(D4('t.cant_compra'))} AS cant_compra, ${sql.raw(D2('t.compra_bruta'))} AS compra_bruta,
            ${sql.raw(D4('t.descuento'))} AS descuento, ${sql.raw(D2('t.compra_neta'))} AS compra_neta,
            ${sql.raw(D2('t.iva'))} AS iva, ${sql.raw(D2('t.total'))} AS total,
            t.almacen, t.centro_costo,
            ${sql.raw(D2('t.precio_venta'))} AS precio_venta, ${sql.raw(D2('t.margen'))} AS margen,
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(CAMPOS_COMPRAS_PROVEEDOR, c.orden, sql`t.fecha_compra DESC, t.id_factura DESC, t.id_producto ASC`, 't.id_factura DESC, t.id_producto ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const resumen =
      pagina[0] ?? (await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} ${desde}`))[0] ?? {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    return {
      total: n(resumen.cnt),
      filas: pagina.map((f) => ({
        idTercero: n(f.id_tercero),
        nit: texto(f.nit),
        proveedor: texto(f.proveedor),
        idProducto: n(f.id_producto),
        referencia: texto(f.referencia),
        producto: texto(f.producto),
        servicio: n(f.fk_product_type) === 1,
        idFactura: n(f.id_factura),
        refFactura: texto(f.ref_factura),
        refProveedor: texto(f.ref_proveedor),
        fechaCompra: texto(f.fecha),
        cantCompra: texto(f.cant_compra) ?? '0.0000',
        compraBruta: cero(f.compra_bruta),
        descuento: texto(f.descuento) ?? '0.0000',
        compraNeta: cero(f.compra_neta),
        iva: cero(f.iva),
        total: cero(f.total),
        almacen: texto(f.almacen),
        centroCosto: texto(f.centro_costo),
        precioVenta: texto(f.precio_venta),
        margen: texto(f.margen),
      })),
      totales: {
        compraBruta: cero(resumen.sum_bruta),
        compraNeta: cero(resumen.sum_neta),
        iva: cero(resumen.sum_iva),
        total: cero(resumen.sum_total),
      },
    };
  }
}
