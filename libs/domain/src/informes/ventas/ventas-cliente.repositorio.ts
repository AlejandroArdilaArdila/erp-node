import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  type FiltroGrilla,
  LEGACY_DB,
  type LegacyDb,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { NO_NC_ABANDONADAS } from '../costos/costos-sql.js';
import {
  condicionCategorias,
  condicionCentroCosto,
  condicionExcluidos,
  type ParametrosVentasCliente,
} from './filtros-ventas.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/**
 * Columnas de la grilla cliente × producto (expresiones de la consulta exterior, sobre el
 * agregado `g`, el tercero `s` y el producto `p`). Ordenar por refFactura ordena por la mayor ref
 * del grupo, como el original.
 */
export const CAMPOS_VENTAS_CLIENTE = {
  nit: { sql: 's.siren', tipo: 'texto' },
  cliente: { sql: 's.nom', tipo: 'texto' },
  referencia: { sql: 'p.ref', tipo: 'texto' },
  producto: { sql: 'p.label', tipo: 'texto' },
  refFactura: { sql: 'g.max_ref', tipo: 'texto' },
  nFacturas: { sql: 'g.n_facturas', tipo: 'numero' },
  usuarioApertura: { sql: 'g.usuario_apertura', tipo: 'texto' },
  fechaVenta: { sql: 'g.fecha_venta', tipo: 'fecha' },
  cantVenta: { sql: 'g.cant_venta', tipo: 'numero' },
  ventaBruta: { sql: 'g.venta_bruta', tipo: 'numero' },
  descuento: { sql: 'g.descuento', tipo: 'numero' },
  ventaNeta: { sql: 'g.venta_neta', tipo: 'numero' },
  iva: { sql: 'g.iva', tipo: 'numero' },
  total: { sql: 'g.total', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoVentasCliente = keyof typeof CAMPOS_VENTAS_CLIENTE;

/**
 * Filtros de fila: se aplican a las LÍNEAS antes de agrupar (refFactura deja solo las líneas de
 * esas facturas, así que cambia las sumas, como en el original). Los demás filtros son de los
 * totales del grupo.
 */
const CAMPOS_FILA = {
  nit: { sql: 's.siren', tipo: 'texto' },
  cliente: { sql: 's.nom', tipo: 'texto' },
  referencia: { sql: 'p.ref', tipo: 'texto' },
  producto: { sql: 'p.label', tipo: 'texto' },
  refFactura: { sql: 'f.ref', tipo: 'texto' },
} satisfies Partial<Record<CampoVentasCliente, CampoGrilla>>;
type CampoFila = keyof typeof CAMPOS_FILA;
const esDeFila = (f: FiltroGrilla<CampoVentasCliente>): f is FiltroGrilla<CampoFila> =>
  f.campo in CAMPOS_FILA;

export interface VentaClienteFila {
  idTercero: number;
  nit: string | null;
  cliente: string | null;
  idProducto: number;
  referencia: string | null;
  producto: string | null;
  servicio: boolean;
  /** Ref. e id de la última factura del grupo. */
  refFactura: string | null;
  idFactura: number;
  nFacturas: number;
  /** Usuario (dispositivo) de la apertura de caja de las facturas. */
  usuarioApertura: string | null;
  /** Última fecha de venta, 'Y-m-d'. */
  fechaVenta: string | null;
  /** Textos decimales; las notas crédito restan. Cantidad con 4 decimales, montos con 2. */
  cantVenta: string;
  ventaBruta: string;
  descuento: string;
  ventaNeta: string;
  iva: string;
  total: string;
}

export interface TotalesVentasCliente {
  ventaBruta: string;
  ventaNeta: string;
  iva: string;
  total: string;
}

export interface FacturaDeFilaCliente {
  idFactura: number;
  ref: string;
  fecha: string | null;
  tipo: 'factura' | 'notaCredito';
  usuarioApertura: string | null;
  cantidad: string;
  ventaBruta: string;
  descuento: string;
  ventaNeta: string;
  iva: string;
  total: string;
}

const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(24,2))`;
const D4 = (e: string) => `CAST(ROUND(${e}, 4) AS DECIMAL(24,4))`;
const CANTIDAD = 'SUM(IF(f.type = 2, -fd.qty, fd.qty))';
const BRUTA = 'SUM(IF(f.type = 2, -1, 1) * ABS(fd.subprice * fd.qty))';
const NETA = 'SUM(IF(f.type = 2 AND fd.total_ht > 0, -fd.total_ht, fd.total_ht))';
const IVA = 'SUM(IF(f.type = 2 AND fd.total_tva > 0, -fd.total_tva, fd.total_tva))';
const TOTAL = 'SUM(IF(f.type = 2 AND fd.total_ttc > 0, -fd.total_ttc, fd.total_ttc))';

export interface OpcionesVentasCliente {
  centroCostoActivo: boolean;
  columnaAlmacenVenta: boolean;
}

/**
 * Informe "Ventas por cliente" (solo lectura): cliente × producto con cantidad, venta bruta,
 * descuento, venta neta, IVA y total del periodo, y las facturas de cada fila. Igual que
 * custom/informes VentasClienteApi::listVentasCliente y detalleFacturasGrilla.
 *
 * Corrige el original: `entity = 1` fijo → la entidad del usuario; sin tabla temporal (el agregado
 * se calcula en la misma consulta con funciones de ventana); montos como DECIMAL.
 */
@Injectable()
export class VentasClienteRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** WHERE de las líneas (whereLineasGrilla): periodo, cliente, categorías, caja, centro de costo y filtros de fila. */
  private dondeLineas(
    entity: number,
    p: ParametrosVentasCliente,
    o: OpcionesVentasCliente,
    filtrosFila: Array<FiltroGrilla<CampoFila>>,
  ): SQL {
    const caja = p.caja
      ? sql`AND EXISTS (SELECT 1 FROM ${t('facture_extrafields')} feap
          INNER JOIN ${t('integrospos_terminal_aperturacierre')} itaap ON itaap.rowid = feap.fk_apertura
          WHERE feap.fk_object = f.rowid AND itaap.fk_user = ${p.caja.usuario}
            AND itaap.fecha_apertura >= CAST(${p.caja.fechaDesde} AS DATE)
            AND itaap.fecha_apertura < DATE_ADD(CAST(${p.caja.fechaHasta} AS DATE), INTERVAL 1 DAY))`
      : sql``;
    return sql`WHERE f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
      AND f.entity = ${entity}
      ${condicionExcluidos()}
      AND f.datef >= CAST(${p.fechaDesde} AS DATE)
      AND f.datef < DATE_ADD(CAST(${p.fechaHasta} AS DATE), INTERVAL 1 DAY)
      ${p.tercero ? sql`AND f.fk_soc = ${p.tercero}` : sql``}
      ${condicionCategorias(p.categorias)}
      ${caja}
      ${condicionCentroCosto(p.centrosCosto, o.centroCostoActivo, o.columnaAlmacenVenta)}
      AND ${condicionesGrilla(CAMPOS_FILA, filtrosFila)}`;
  }

  async consultar(
    c: ConsultaGrilla<CampoVentasCliente>,
    entity: number,
    p: ParametrosVentasCliente,
    o: OpcionesVentasCliente,
  ): Promise<{ filas: VentaClienteFila[]; total: number; totales: TotalesVentasCliente }> {
    const filtrosFila = c.filtros.filter(esDeFila);
    const filtrosGrupo = c.filtros.filter((f) => !esDeFila(f));
    const agregado = sql`SELECT f.fk_soc AS id_soc, fd.fk_product AS id_prod,
          MAX(f.rowid) AS id_factura, MAX(f.ref) AS max_ref, COUNT(DISTINCT f.rowid) AS n_facturas,
          MAX(ita.device_ape) AS usuario_apertura, MAX(f.datef) AS fecha_venta,
          ${sql.raw(CANTIDAD)} AS cant_venta,
          ${sql.raw(BRUTA)} AS venta_bruta,
          ${sql.raw(`${BRUTA} - ${NETA}`)} AS descuento,
          ${sql.raw(NETA)} AS venta_neta,
          ${sql.raw(IVA)} AS iva,
          ${sql.raw(TOTAL)} AS total
        FROM ${t('facture')} f
        JOIN ${t('facturedet')} fd ON fd.fk_facture = f.rowid
        JOIN ${t('societe')} s ON s.rowid = f.fk_soc
        JOIN ${t('product')} p ON p.rowid = fd.fk_product
        LEFT JOIN ${t('facture_extrafields')} fe ON fe.fk_object = f.rowid
        LEFT JOIN ${t('integrospos_terminal_aperturacierre')} ita ON ita.rowid = fe.fk_apertura
        ${this.dondeLineas(entity, p, o, filtrosFila)}
        GROUP BY f.fk_soc, fd.fk_product`;
    const desde = sql`FROM (${agregado}) g
        JOIN ${t('societe')} s ON s.rowid = g.id_soc
        JOIN ${t('product')} p ON p.rowid = g.id_prod
        LEFT JOIN ${t('facture')} fr ON fr.rowid = g.id_factura
        WHERE ${condicionesGrilla(CAMPOS_VENTAS_CLIENTE, filtrosGrupo)}`;
    const sumas = (sobre: string) =>
      sql.raw(`${D2(`SUM(g.venta_bruta)${sobre}`)} AS sum_bruta,
        ${D2(`SUM(g.venta_neta)${sobre}`)} AS sum_neta,
        ${D2(`SUM(g.iva)${sobre}`)} AS sum_iva,
        ${D2(`SUM(g.total)${sobre}`)} AS sum_total`);
    const pagina = await this.filas(
      sql`SELECT s.rowid AS id_tercero, s.siren AS nit, s.nom AS cliente,
            p.rowid AS id_producto, p.ref AS referencia, p.label AS producto, p.fk_product_type,
            fr.ref AS ref_factura, g.id_factura, g.n_facturas, g.usuario_apertura,
            DATE_FORMAT(g.fecha_venta, '%Y-%m-%d') AS fecha,
            ${sql.raw(D4('g.cant_venta'))} AS cant_venta, ${sql.raw(D2('g.venta_bruta'))} AS venta_bruta,
            ${sql.raw(D2('g.descuento'))} AS descuento, ${sql.raw(D2('g.venta_neta'))} AS venta_neta,
            ${sql.raw(D2('g.iva'))} AS iva, ${sql.raw(D2('g.total'))} AS total,
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(CAMPOS_VENTAS_CLIENTE, c.orden, sql`g.fecha_venta DESC, s.rowid ASC, p.rowid ASC`, 's.rowid ASC, p.rowid ASC')}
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
        cliente: texto(f.cliente),
        idProducto: n(f.id_producto),
        referencia: texto(f.referencia),
        producto: texto(f.producto),
        servicio: n(f.fk_product_type) === 1,
        refFactura: texto(f.ref_factura),
        idFactura: n(f.id_factura),
        nFacturas: n(f.n_facturas),
        usuarioApertura: texto(f.usuario_apertura),
        fechaVenta: texto(f.fecha),
        cantVenta: texto(f.cant_venta) ?? '0.0000',
        ventaBruta: cero(f.venta_bruta),
        descuento: cero(f.descuento),
        ventaNeta: cero(f.venta_neta),
        iva: cero(f.iva),
        total: cero(f.total),
      })),
      totales: {
        ventaBruta: cero(resumen.sum_bruta),
        ventaNeta: cero(resumen.sum_neta),
        iva: cero(resumen.sum_iva),
        total: cero(resumen.sum_total),
      },
    };
  }

  /** Facturas que suman una fila (cliente × producto), con los mismos filtros de líneas. */
  async facturasDeFila(
    entity: number,
    idTercero: number,
    idProducto: number,
    p: ParametrosVentasCliente,
    o: OpcionesVentasCliente,
    filtros: Array<FiltroGrilla<CampoVentasCliente>>,
  ): Promise<FacturaDeFilaCliente[]> {
    const filas = await this.filas(
      sql`SELECT f.rowid AS id, f.ref, DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha, f.type,
            MAX(ita.device_ape) AS usuario_apertura,
            ${sql.raw(D4(CANTIDAD))} AS cantidad, ${sql.raw(D2(BRUTA))} AS venta_bruta,
            ${sql.raw(D2(`${BRUTA} - ${NETA}`))} AS descuento, ${sql.raw(D2(NETA))} AS venta_neta,
            ${sql.raw(D2(IVA))} AS iva, ${sql.raw(D2(TOTAL))} AS total
          FROM ${t('facture')} f
          JOIN ${t('facturedet')} fd ON fd.fk_facture = f.rowid
          JOIN ${t('societe')} s ON s.rowid = f.fk_soc
          JOIN ${t('product')} p ON p.rowid = fd.fk_product
          LEFT JOIN ${t('facture_extrafields')} fe ON fe.fk_object = f.rowid
          LEFT JOIN ${t('integrospos_terminal_aperturacierre')} ita ON ita.rowid = fe.fk_apertura
          ${this.dondeLineas(entity, p, o, filtros.filter(esDeFila))}
            AND f.fk_soc = ${idTercero} AND fd.fk_product = ${idProducto}
          GROUP BY f.rowid, f.ref, f.datef, f.type
          ORDER BY f.datef ASC, f.rowid ASC`,
    );
    const cero = (v: unknown) => texto(v) ?? '0.00';
    return filas.map((f) => ({
      idFactura: n(f.id),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      tipo: n(f.type) === 2 ? 'notaCredito' : 'factura',
      usuarioApertura: texto(f.usuario_apertura),
      cantidad: texto(f.cantidad) ?? '0.0000',
      ventaBruta: cero(f.venta_bruta),
      descuento: cero(f.descuento),
      ventaNeta: cero(f.venta_neta),
      iva: cero(f.iva),
      total: cero(f.total),
    }));
  }
}
