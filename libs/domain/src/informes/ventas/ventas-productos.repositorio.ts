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
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import {
  type ColumnasCosto,
  conParticipacionAlmacen,
  type CostoSql,
  costoUnitarioSql,
  costoVistaSql,
  type FuenteCosto,
  fleteLineaSql,
  impuestosEspecialesSql,
  margenPctSql,
  NO_NC_ABANDONADAS,
  type TipoMargen,
} from '../costos/costos-sql.js';
import {
  condicionCategorias,
  condicionCentroCosto,
  condicionExcluidos,
  condicionUsuarios,
  type ParametrosVentas,
} from './filtros-ventas.js';
import { consultarExplicacion, type DatosExplicacion } from './explicar-margen.repositorio.js';

const P = PREFIJO_LEGADO;
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Fuentes del costo de este informe: la propia "promedio de compras del período" y las comunes. */
export type FuenteCostoVentasProductos = 'periodo' | FuenteCosto;

/**
 * Columnas de la grilla, sobre la subconsulta agrupada por producto `x`. ref, nombre e id son del
 * producto; las demás son totales del periodo (el original las filtraba con HAVING: el resultado
 * es el mismo).
 */
export const CAMPOS_VENTAS_PRODUCTOS = {
  id: { sql: 'x.rowid', tipo: 'numero' },
  ref: { sql: 'x.ref', tipo: 'texto' },
  nombre: { sql: 'x.label', tipo: 'texto' },
  cantidad: { sql: 'x.qty', tipo: 'numero' },
  precioPromedio: { sql: 'x.pricemed', tipo: 'numero' },
  total: { sql: 'x.total', tipo: 'numero' },
  totalSinIva: { sql: 'x.total_sin_iva', tipo: 'numero' },
  costoPromedio: { sql: 'x.costo_promedio', tipo: 'numero' },
  cmv: { sql: 'x.cmv_estimado', tipo: 'numero' },
  margenValor: { sql: 'x.margen_valor', tipo: 'numero' },
  margenPorcentaje: { sql: 'x.margen_porcentaje', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoVentasProductos = keyof typeof CAMPOS_VENTAS_PRODUCTOS;
/** Columnas que no son totales: filtrarlas no cambia cómo se suman los totales del pie. */
const CAMPOS_DE_PRODUCTO: readonly CampoVentasProductos[] = ['id', 'ref', 'nombre'];

export interface VentaProductoFila {
  id: number;
  ref: string;
  nombre: string | null;
  servicio: boolean;
  /** Textos decimales exactos (2 decimales). Las notas crédito restan. */
  cantidad: string;
  /** Venta con IVA ÷ cantidad. */
  precioPromedio: string | null;
  total: string;
  totalSinIva: string;
  /** Costo unitario (con o sin IVA según la configuración del informe). */
  costoPromedio: string;
  /** Costo de la mercancía vendida (con o sin IVA según la configuración). */
  cmv: string;
  cmvSinIva: string;
  /** Venta sin IVA − costo sin IVA. */
  margenValor: string;
  /** Con la fórmula de la empresa (PRECIOS_TIPO_MARGEN); null si no aplica (divisor 0). */
  margenPorcentaje: string | null;
  /** Mayor % de descuento de sus líneas (para marcar el margen). */
  descuentoMaximo: string;
}

export interface TotalesVentasProductos {
  total: string;
  totalSinIva: string;
  cmv: string;
  cmvSinIva: string;
  /** Venta sin IVA − costo sin IVA. */
  margen: string;
}

export interface OpcionesCostoConsulta {
  fuente: FuenteCostoVentasProductos;
  conIva: boolean;
  tipoMargen: TipoMargen;
  centroCostoActivo: boolean;
  columnas: ColumnasCosto;
  /** ¿Existe facture_extrafields.fk_almacen_venta? (centro de costo). */
  columnaAlmacenVenta: boolean;
}

const D = (expr: string) => `CAST(${expr} AS DECIMAL(24,2))`;
const QTY = 'IF(f.type = 2, fd.qty*-1, fd.qty)';
const TTC = 'IF(f.type = 2 AND fd.total_ttc > 0, fd.total_ttc * -1, fd.total_ttc)';
const VENTA_SIN_IVA = 'SUM(IF(f.type = 2 AND fd.total_ht > 0, fd.total_ht * -1, fd.total_ht))';

/**
 * Costo "promedio de compras del período" (la fuente por defecto del informe): costo promedio de
 * las facturas de compra validadas del periodo (total sin IVA + impuestos especiales + flete, ÷
 * cantidad); si no hubo compras, promedio simple de los precios de proveedor registrados en el
 * periodo. No respalda con el PMP: sin compras ni precios del periodo, el costo es 0.
 *
 * Corrige el original: las fechas iban pegadas al SQL (inyección) y el precio de proveedor usaba
 * `datec BETWEEN 'desde' AND 'hasta'` sobre una fecha con hora, que dejaba fuera el último día.
 */
function costoPeriodo(
  cols: ColumnasCosto,
  desde: string,
  hasta: string,
): { costo: CostoSql; params: SQL } {
  const impLinea = impuestosEspecialesSql('cde', cols.lineaCompra, 'impuesto_consumo');
  const impPfp = impuestosEspecialesSql('pfe', cols.precioProveedor);
  const flete = fleteLineaSql('cde', cols);
  const join = sql`
    LEFT JOIN (
      SELECT cd.fk_product,
             SUM(cd.total_ht + ${sql.raw(impLinea)} + ${sql.raw(flete)}) / NULLIF(SUM(cd.qty), 0) AS costo_promedio_compra
      FROM ${sql.raw(`${P}facture_fourn_det`)} AS cd
      INNER JOIN ${sql.raw(`${P}facture_fourn`)} AS c ON c.rowid = cd.fk_facture_fourn
      LEFT JOIN ${sql.raw(`${P}facture_fourn_det_extrafields`)} AS cde ON cde.fk_object = cd.rowid
      WHERE c.fk_statut >= 1 AND c.datef BETWEEN ${desde} AND ${hasta}
      GROUP BY cd.fk_product
      HAVING SUM(cd.qty) > 0
    ) AS compras ON compras.fk_product = p.rowid
    LEFT JOIN (
      SELECT pf.fk_product, ROUND(AVG(pf.unitprice + ${sql.raw(impPfp)}), 2) AS costo_promedio_fourn
      FROM ${sql.raw(`${P}product_fournisseur_price`)} pf
      LEFT JOIN ${sql.raw(`${P}product_fournisseur_price_extrafields`)} AS pfe ON pfe.fk_object = pf.rowid
      WHERE pf.entity = 1
        AND pf.datec >= CAST(${desde} AS DATE) AND pf.datec < DATE_ADD(CAST(${hasta} AS DATE), INTERVAL 1 DAY)
        AND pf.unitprice > 0
      GROUP BY pf.fk_product
    ) AS proveedor ON proveedor.fk_product = p.rowid`;
  const conPart = conParticipacionAlmacen(
    {
      expr: 'COALESCE(compras.costo_promedio_compra, proveedor.costo_promedio_fourn, 0)',
      join: '',
    },
    cols,
  );
  return { costo: conPart, params: join };
}

function aFila(f: Fila): VentaProductoFila {
  return {
    id: n(f.rowid),
    ref: texto(f.ref) ?? '',
    nombre: texto(f.label),
    servicio: n(f.fk_product_type) === 1,
    cantidad: texto(f.qty) ?? '0.00',
    precioPromedio: texto(f.pricemed),
    total: texto(f.total) ?? '0.00',
    totalSinIva: texto(f.total_sin_iva) ?? '0.00',
    costoPromedio: texto(f.costo_promedio) ?? '0.00',
    cmv: texto(f.cmv_estimado) ?? '0.00',
    cmvSinIva: texto(f.cmv_sin_iva) ?? '0.00',
    margenValor: texto(f.margen_valor) ?? '0.00',
    margenPorcentaje: texto(f.margen_porcentaje),
    descuentoMaximo: texto(f.con_descuento) ?? '0',
  };
}

/**
 * Informe "Ventas de productos" (solo lectura): por producto, cantidad, venta con y sin IVA, costo
 * y margen del periodo. Igual que custom/informes VentasProductosApi::listVentasProductos.
 */
@Injectable()
export class VentasProductosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Consulta agrupada por producto (la `x` de la grilla). */
  private agrupada(entity: number, p: ParametrosVentas, o: OpcionesCostoConsulta): SQL {
    let costo: CostoSql;
    let joinCosto: SQL;
    if (o.fuente === 'periodo') {
      const r = costoPeriodo(o.columnas, p.fechaDesde, p.fechaHasta);
      costo = r.costo;
      joinCosto = sql`${r.params}${sql.raw(r.costo.join)}`;
    } else {
      costo = costoUnitarioSql(o.fuente, o.columnas);
      joinCosto = sql.raw(costo.join);
    }
    const cmv = `SUM(${QTY} * ${costo.expr})`;
    const cmvVista = `SUM(${QTY} * ${costoVistaSql(costo.expr, o.conIva, 'fd.tva_tx')})`;
    const columnas = `p.rowid, p.ref, p.label, p.fk_product_type,
        ${D(`ROUND(SUM(${QTY}), 2)`)} AS qty,
        ${D(`ROUND(SUM(${TTC}) / NULLIF(SUM(${QTY}), 0), 2)`)} AS pricemed,
        ${D(`ROUND(SUM(${TTC}), 2)`)} AS total,
        ${D(`ROUND(${VENTA_SIN_IVA}, 2)`)} AS total_sin_iva,
        ${D(`ROUND(COALESCE(${cmvVista} / NULLIF(SUM(${QTY}), 0), 0), 2)`)} AS costo_promedio,
        ${D(`ROUND(${cmvVista}, 2)`)} AS cmv_estimado,
        ${D(`ROUND(${cmv}, 2)`)} AS cmv_sin_iva,
        ${D(`ROUND(${VENTA_SIN_IVA} - ${cmv}, 2)`)} AS margen_valor,
        ${D(margenPctSql(VENTA_SIN_IVA, cmv, o.tipoMargen))} AS margen_porcentaje,
        MAX(COALESCE(fd.remise_percent, 0)) AS con_descuento,
        SUM(${TTC}) AS raw_total, ${VENTA_SIN_IVA} AS raw_total_sin_iva,
        ${cmvVista} AS raw_cmv, ${cmv} AS raw_cmv_sin_iva`;
    return sql`SELECT ${sql.raw(columnas)}
      FROM ${sql.raw(`${P}facture`)} f
      INNER JOIN ${sql.raw(`${P}facturedet`)} fd ON fd.fk_facture = f.rowid
      INNER JOIN ${sql.raw(`${P}product`)} p ON fd.fk_product = p.rowid
      ${joinCosto}
      WHERE f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
        AND f.entity = ${entity}
        AND f.datef BETWEEN ${p.fechaDesde} AND ${p.fechaHasta}
        ${condicionUsuarios(p.usuarios)}
        ${condicionExcluidos()}
        ${condicionCentroCosto(p.centrosCosto, o.centroCostoActivo, o.columnaAlmacenVenta)}
        ${condicionCategorias(p.categorias)}
      GROUP BY p.rowid`;
  }

  async consultar(
    c: ConsultaGrilla<CampoVentasProductos>,
    entity: number,
    p: ParametrosVentas,
    o: OpcionesCostoConsulta,
  ): Promise<{ filas: VentaProductoFila[]; total: number; totales: TotalesVentasProductos }> {
    const desde = sql`(${this.agrupada(entity, p, o)}) AS x`;
    const where = condicionesGrilla(CAMPOS_VENTAS_PRODUCTOS, c.filtros);
    // Como el original: sin filtros de totales, los totales del pie suman los valores sin
    // redondear (la suma de las líneas); con filtros de totales, los redondeados por producto.
    const deTotales = c.filtros.some((f) => !CAMPOS_DE_PRODUCTO.includes(f.campo));
    const [t0, t1, t2, t3] = deTotales
      ? ['total', 'total_sin_iva', 'cmv_estimado', 'cmv_sin_iva']
      : ['raw_total', 'raw_total_sin_iva', 'raw_cmv', 'raw_cmv_sin_iva'];
    const sumas = (sobre: string) =>
      sql.raw(`${D(`ROUND(SUM(x.${t0})${sobre}, 2)`)} AS sum_total,
        ${D(`ROUND(SUM(x.${t1})${sobre}, 2)`)} AS sum_total_sin_iva,
        ${D(`ROUND(SUM(x.${t2})${sobre}, 2)`)} AS sum_cmv,
        ${D(`ROUND(SUM(x.${t3})${sobre}, 2)`)} AS sum_cmv_sin_iva`);

    // Página, conteo y totales en una sola pasada (funciones de ventana antes del LIMIT).
    const pagina = await this.filas(
      sql`SELECT x.*, COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          FROM ${desde} WHERE ${where}
          ORDER BY ${ordenGrilla(CAMPOS_VENTAS_PRODUCTOS, c.orden, sql`x.qty DESC, x.rowid ASC`, 'x.rowid ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    // Página vacía (más allá del final): conteo y totales aparte.
    const resumen =
      pagina[0] ??
      (
        await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} FROM ${desde} WHERE ${where}`)
      )[0] ??
      {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    const totalSinIva = cero(resumen.sum_total_sin_iva);
    const cmvSinIva = cero(resumen.sum_cmv_sin_iva);
    return {
      total: n(resumen.cnt),
      filas: pagina.map(aFila),
      totales: {
        total: cero(resumen.sum_total),
        totalSinIva,
        cmv: cero(resumen.sum_cmv),
        cmvSinIva,
        margen: Decimal.desdeTexto(totalSinIva)
          .restar(Decimal.desdeTexto(cmvSinIva))
          .redondear(2)
          .toString(),
      },
    };
  }

  /**
   * Datos del "¿Cómo se calculó?" de un producto en el periodo (explicarRentabilidad): el mismo
   * costo y los mismos filtros de la grilla; el costo de las fuentes comunes, solo de ese producto.
   */
  explicar(
    entity: number,
    idProducto: number,
    p: ParametrosVentas,
    o: OpcionesCostoConsulta,
  ): Promise<DatosExplicacion> {
    let costo: { expr: string; join: SQL };
    if (o.fuente === 'periodo') {
      const r = costoPeriodo(o.columnas, p.fechaDesde, p.fechaHasta);
      costo = { expr: r.costo.expr, join: sql`${r.params}${sql.raw(r.costo.join)}` };
    } else {
      const c = costoUnitarioSql(o.fuente, o.columnas, 'p', `= ${idProducto}`);
      costo = { expr: c.expr, join: sql.raw(c.join) };
    }
    return consultarExplicacion(this.db, {
      entity,
      idProducto,
      idCliente: null,
      desde: p.fechaDesde,
      hasta: p.fechaHasta,
      filtros: sql`${condicionUsuarios(p.usuarios)}
        ${condicionExcluidos()}
        ${condicionCentroCosto(p.centrosCosto, o.centroCostoActivo, o.columnaAlmacenVenta)}
        ${condicionCategorias(p.categorias)}`,
      costo,
      tipo: o.tipoMargen,
      columnas: o.columnas,
    });
  }
}
