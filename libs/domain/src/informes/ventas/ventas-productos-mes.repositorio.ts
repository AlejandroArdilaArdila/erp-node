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
  costoUnitarioSql,
  costoVistaSql,
  type FuenteCosto,
  margenPctSql,
  NO_NC_ABANDONADAS,
  type TipoMargen,
} from '../costos/costos-sql.js';
import {
  condicionCategorias,
  condicionCentroCosto,
  condicionExcluidos,
  condicionUsuarios,
  type ParametrosVentasMes,
} from './filtros-ventas.js';
import { consultarExplicacion, type DatosExplicacion } from './explicar-margen.repositorio.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(24,2))`;

const QTY = 'IF(f.type = 2, fd.qty * -1, fd.qty)';
const neto = (campo: string) => `IF(f.type = 2 AND fd.${campo} > 0, fd.${campo} * -1, fd.${campo})`;

/**
 * Columnas de la grilla (cliente × producto), sobre los grupos `a`. Los totales se filtran y
 * ordenan con el mismo redondeo que se muestra; la rentabilidad, en % (fórmula de la empresa) o
 * en pesos según `modoRentabilidad`, como el original.
 */
export function camposVentasProductosMes(modo: 'pct' | 'monto', tipo: TipoMargen) {
  return {
    cliente: { sql: 'a.nombre_cliente', tipo: 'texto' },
    nit: { sql: 'a.cliente_nit', tipo: 'texto' },
    refProducto: { sql: 'a.ref_producto', tipo: 'texto' },
    producto: { sql: 'a.nombre_item', tipo: 'texto' },
    valorAntesImpuesto: { sql: 'ROUND(a.ht_raw, 2)', tipo: 'numero' },
    impuesto: { sql: 'ROUND(a.tva_raw, 2)', tipo: 'numero' },
    valorTotal: { sql: 'ROUND(a.ttc_raw, 2)', tipo: 'numero' },
    costo: { sql: 'ROUND(a.costo_vista_raw, 2)', tipo: 'numero' },
    rentabilidad: {
      sql:
        modo === 'monto'
          ? 'ROUND(a.ht_raw - a.costo_raw, 2)'
          : margenPctSql('a.ht_raw', 'a.costo_raw', tipo),
      tipo: 'numero',
    },
  } satisfies Record<string, CampoGrilla>;
}
export type CampoVentasProductosMes = keyof ReturnType<typeof camposVentasProductosMes>;

export interface VentaProductoMesFila {
  idCliente: number;
  cliente: string | null;
  nit: string | null;
  idProducto: number;
  refProducto: string | null;
  producto: string | null;
  /** Textos decimales (2 decimales); las notas crédito restan. */
  valorAntesImpuesto: string;
  impuesto: string;
  valorTotal: string;
  /** Costo de lo vendido (con o sin IVA según la configuración del informe). */
  costo: string;
  costoSinIva: string;
  /** % con la fórmula de la empresa; null si no aplica (divisor 0). */
  rentabilidad: string | null;
  /** Valor antes de impuesto − costo sin IVA. */
  margenValor: string;
  descuentoMaximo: string;
}

export interface TotalesVentasProductosMes {
  valorAntesImpuesto: string;
  impuesto: string;
  valorTotal: string;
  costo: string;
  costoSinIva: string;
}

export interface DiaVentaProductoMes {
  /** 'Y-m-d'. */
  fecha: string;
  cantidad: string;
  valorAntesImpuesto: string;
  impuesto: string;
  valorTotal: string;
  costo: string;
  costoSinIva: string;
  rentabilidad: string | null;
  descuentoMaximo: string;
}

export interface OpcionesVentasProductosMes {
  fuente: FuenteCosto;
  conIva: boolean;
  tipoMargen: TipoMargen;
  centroCostoActivo: boolean;
  columnas: ColumnasCosto;
  columnaAlmacenVenta: boolean;
}

/**
 * Informe "Ventas de productos por mes" (solo lectura): por cliente × producto, venta antes de
 * impuesto, IVA, total, costo y rentabilidad del periodo, y el detalle por día de cada fila. Igual
 * que custom/informes VentasProductosPorMesApi::listVentasProductosPorMes y
 * listDetalleDiarioVentasProductosPorMes.
 *
 * Corrige el original: `entity = 1` fijo → la entidad del usuario; con la página vacía (más allá
 * del final) los totales del pie salían en 0: aquí siempre son los de los grupos filtrados.
 */
@Injectable()
export class VentasProductosMesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Filtros comunes de las líneas (sqlFiltrosComunes): periodo, usuarios, categorías, producto, centro de costo y excluidos. */
  private filtrosComunes(p: ParametrosVentasMes, o: OpcionesVentasProductosMes): SQL {
    return sql`AND f.datef BETWEEN ${p.fechaDesde} AND ${p.fechaHasta}
      ${condicionUsuarios(p.usuarios)}
      ${condicionCategorias(p.categorias)}
      ${p.producto ? sql`AND fd.fk_product = ${p.producto}` : sql``}
      ${condicionCentroCosto(p.centrosCosto, o.centroCostoActivo, o.columnaAlmacenVenta)}
      ${condicionExcluidos()}`;
  }

  async consultar(
    c: ConsultaGrilla<CampoVentasProductosMes>,
    entity: number,
    p: ParametrosVentasMes,
    o: OpcionesVentasProductosMes,
  ): Promise<{ filas: VentaProductoMesFila[]; total: number; totales: TotalesVentasProductosMes }> {
    const campos = camposVentasProductosMes(p.modoRentabilidad, o.tipoMargen);
    const costo = costoUnitarioSql(o.fuente, o.columnas);
    const vista = costoVistaSql(costo.expr, o.conIva, 'fd.tva_tx');
    const agrupado = sql`WITH agrupado AS (
        SELECT s.rowid AS id_cliente, ANY_VALUE(s.nom) AS nombre_cliente, ANY_VALUE(s.siren) AS cliente_nit,
               p.rowid AS id_producto, ANY_VALUE(p.ref) AS ref_producto, ANY_VALUE(p.label) AS nombre_item,
               SUM(${sql.raw(neto('total_ht'))}) AS ht_raw,
               SUM(${sql.raw(neto('total_tva'))}) AS tva_raw,
               SUM(${sql.raw(neto('total_ttc'))}) AS ttc_raw,
               SUM(${sql.raw(QTY)} * COALESCE(${sql.raw(costo.expr)}, 0)) AS costo_raw,
               SUM(${sql.raw(QTY)} * COALESCE(${sql.raw(vista)}, 0)) AS costo_vista_raw,
               MAX(COALESCE(fd.remise_percent, 0)) AS con_descuento
        FROM ${t('facturedet')} fd
        INNER JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
        INNER JOIN ${t('societe')} s ON s.rowid = f.fk_soc
        INNER JOIN ${t('product')} p ON p.rowid = fd.fk_product
        ${sql.raw(costo.join)}
        WHERE f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
          AND f.entity = ${entity}
          ${this.filtrosComunes(p, o)}
        GROUP BY s.rowid, p.rowid
      )`;
    const where = condicionesGrilla(campos, c.filtros);
    const sumas = (sobre: string) =>
      sql.raw(`${D2(`SUM(a.ht_raw)${sobre}`)} AS sum_ht, ${D2(`SUM(a.tva_raw)${sobre}`)} AS sum_tva,
        ${D2(`SUM(a.ttc_raw)${sobre}`)} AS sum_ttc, ${D2(`SUM(a.costo_vista_raw)${sobre}`)} AS sum_costo,
        ${D2(`SUM(a.costo_raw)${sobre}`)} AS sum_costo_sin_iva`);
    const pagina = await this.filas(
      sql`${agrupado}
        SELECT a.id_cliente, a.nombre_cliente, a.cliente_nit, a.id_producto, a.ref_producto, a.nombre_item,
               ${sql.raw(D2('a.ht_raw'))} AS ht, ${sql.raw(D2('a.tva_raw'))} AS tva, ${sql.raw(D2('a.ttc_raw'))} AS ttc,
               ${sql.raw(D2('a.costo_vista_raw'))} AS costo, ${sql.raw(D2('a.costo_raw'))} AS costo_sin_iva,
               CAST(${sql.raw(margenPctSql('a.ht_raw', 'a.costo_raw', o.tipoMargen))} AS DECIMAL(24,2)) AS rentabilidad,
               ${sql.raw(D2('a.ht_raw - a.costo_raw'))} AS margen_valor, a.con_descuento,
               COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
        FROM agrupado a WHERE ${where}
        ORDER BY ${ordenGrilla(campos, c.orden, sql`a.nombre_cliente ASC, a.nombre_item ASC, a.id_cliente ASC, a.id_producto ASC`, 'a.id_cliente ASC, a.id_producto ASC')}
        LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const resumen =
      pagina[0] ??
      (
        await this.filas(
          sql`${agrupado} SELECT COUNT(*) AS cnt, ${sumas('')} FROM agrupado a WHERE ${where}`,
        )
      )[0] ??
      {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    return {
      total: n(resumen.cnt),
      filas: pagina.map((f) => ({
        idCliente: n(f.id_cliente),
        cliente: texto(f.nombre_cliente),
        nit: texto(f.cliente_nit),
        idProducto: n(f.id_producto),
        refProducto: texto(f.ref_producto),
        producto: texto(f.nombre_item),
        valorAntesImpuesto: cero(f.ht),
        impuesto: cero(f.tva),
        valorTotal: cero(f.ttc),
        costo: cero(f.costo),
        costoSinIva: cero(f.costo_sin_iva),
        rentabilidad: texto(f.rentabilidad),
        margenValor: cero(f.margen_valor),
        descuentoMaximo: texto(f.con_descuento) ?? '0',
      })),
      totales: {
        valorAntesImpuesto: cero(resumen.sum_ht),
        impuesto: cero(resumen.sum_tva),
        valorTotal: cero(resumen.sum_ttc),
        costo: cero(resumen.sum_costo),
        costoSinIva: cero(resumen.sum_costo_sin_iva),
      },
    };
  }

  /**
   * Detalle por día de una fila cliente × producto, con los filtros comunes (no los de columna).
   * llx_facture.datef es DATE: agrupar por la columna es agrupar por día.
   */
  async detalleDiario(
    entity: number,
    idCliente: number,
    idProducto: number,
    p: ParametrosVentasMes,
    o: OpcionesVentasProductosMes,
  ): Promise<DiaVentaProductoMes[]> {
    const costo = costoUnitarioSql(o.fuente, o.columnas);
    const vista = costoVistaSql(costo.expr, o.conIva, 'fd.tva_tx');
    const ht = `ROUND(SUM(${neto('total_ht')}), 2)`;
    const costoSinIva = `ROUND(SUM(${QTY} * ${costo.expr}), 2)`;
    const filas = await this.filas(
      sql`SELECT DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
            CAST(ROUND(SUM(${sql.raw(QTY)}), 2) AS DECIMAL(24,2)) AS cantidad,
            CAST(${sql.raw(ht)} AS DECIMAL(24,2)) AS ht,
            ${sql.raw(D2(`SUM(${neto('total_tva')})`))} AS tva,
            ${sql.raw(D2(`SUM(${neto('total_ttc')})`))} AS ttc,
            ${sql.raw(D2(`SUM(${QTY} * ${vista})`))} AS costo,
            CAST(${sql.raw(costoSinIva)} AS DECIMAL(24,2)) AS costo_sin_iva,
            CAST(${sql.raw(margenPctSql(ht, costoSinIva, o.tipoMargen))} AS DECIMAL(24,2)) AS rentabilidad,
            MAX(COALESCE(fd.remise_percent, 0)) AS con_descuento
          FROM ${t('facturedet')} fd
          INNER JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
          INNER JOIN ${t('product')} p ON p.rowid = fd.fk_product
          ${sql.raw(costo.join)}
          WHERE f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
            AND f.entity = ${entity}
            AND f.fk_soc = ${idCliente}
            AND fd.fk_product = ${idProducto}
            ${this.filtrosComunes(p, o)}
          GROUP BY f.datef
          ORDER BY fecha ASC`,
    );
    const cero = (v: unknown) => texto(v) ?? '0.00';
    return filas.map((f) => ({
      fecha: texto(f.fecha) ?? '',
      cantidad: cero(f.cantidad),
      valorAntesImpuesto: cero(f.ht),
      impuesto: cero(f.tva),
      valorTotal: cero(f.ttc),
      costo: cero(f.costo),
      costoSinIva: cero(f.costo_sin_iva),
      rentabilidad: texto(f.rentabilidad),
      descuentoMaximo: texto(f.con_descuento) ?? '0',
    }));
  }

  /**
   * Datos del "¿Cómo se calculó?" de una fila cliente × producto (o de todo el producto, sin
   * cliente) con los filtros comunes, el costo y los signos de la grilla (explicarRentabilidad).
   */
  explicar(
    entity: number,
    idProducto: number,
    idCliente: number | null,
    p: ParametrosVentasMes,
    o: OpcionesVentasProductosMes,
  ): Promise<DatosExplicacion> {
    const c = costoUnitarioSql(o.fuente, o.columnas, 'p', `= ${idProducto}`);
    return consultarExplicacion(this.db, {
      entity,
      idProducto,
      idCliente,
      desde: p.fechaDesde,
      hasta: p.fechaHasta,
      filtros: this.filtrosComunes(p, o),
      costo: { expr: c.expr, join: sql.raw(c.join) },
      tipo: o.tipoMargen,
      columnas: o.columnas,
    });
  }
}
