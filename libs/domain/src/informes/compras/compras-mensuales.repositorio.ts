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
import {
  condicionCategoriasProducto,
  condicionCentroCostoCompra,
  condicionProductosCompras,
  condicionTipoProveedor,
  n,
  noNcAbandonadasCompra,
  type OpcionesCompras,
  type ParametrosComprasMensuales,
  texto,
  totalConSigno,
} from './filtros-compras.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;

export const MESES_CORTOS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
] as const;
export type MesCorto = (typeof MESES_CORTOS)[number];

const columnasMeses = (alias: string) =>
  Object.fromEntries(
    MESES_CORTOS.map((m, i) => [m, { sql: `${alias}.m${i + 1}`, tipo: 'numero' as const }]),
  ) as Record<MesCorto, CampoGrilla>;

/** Columnas de la grilla (consulta final `z`, una fila por proveedor). */
export const CAMPOS_COMPRAS_MENSUALES = {
  nit: { sql: 'z.nit', tipo: 'texto' },
  proveedor: { sql: 'z.proveedor', tipo: 'texto' },
  ...columnasMeses('z'),
  totalAnual: { sql: 'z.total_anual', tipo: 'numero' },
  porcentajeParticipacion: { sql: 'z.pct_part', tipo: 'numero' },
  valorPonderado: { sql: 'z.valor_pond', tipo: 'numero' },
  porcentajePonderado: { sql: 'z.pct_pond', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoComprasMensuales = keyof typeof CAMPOS_COMPRAS_MENSUALES;

/** Filtros del proveedor: antes de agrupar, cambian el total general (base del % de participación). */
const CAMPOS_PROVEEDOR = {
  nit: { sql: 's.siren', tipo: 'texto' },
  proveedor: { sql: 's.nom', tipo: 'texto' },
} satisfies Partial<Record<CampoComprasMensuales, CampoGrilla>>;
/** Filtros de totales: después del % de participación y antes del ponderado (como el HAVING del original). */
const CAMPOS_TOTALES = {
  ...columnasMeses('h'),
  totalAnual: { sql: 'h.total_anual', tipo: 'numero' },
  porcentajeParticipacion: { sql: 'h.pct_part', tipo: 'numero' },
  valorPonderado: { sql: '(h.total_anual * h.pct_part / 100)', tipo: 'numero' },
} satisfies Partial<Record<CampoComprasMensuales, CampoGrilla>>;
type CampoProveedor = keyof typeof CAMPOS_PROVEEDOR;
type CampoTotales = keyof typeof CAMPOS_TOTALES;

export interface CompraMensualFila {
  idProveedor: number;
  nit: string | null;
  proveedor: string | null;
  /** Total con IVA de las facturas de cada mes (textos decimales; las notas crédito restan). */
  meses: Record<MesCorto, string>;
  totalAnual: string;
  /** % del total anual sobre el total general (4 decimales). */
  porcentajeParticipacion: string;
  /** totalAnual × participación. */
  valorPonderado: string;
  /** % del valor ponderado sobre la suma de los ponderados de las filas (4 decimales). */
  porcentajePonderado: string;
}

export interface TotalesComprasMensuales {
  meses: Record<MesCorto, string>;
  totalAnual: string;
  valorPonderado: string;
}

const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(24,2))`;
const D4 = (e: string) => `CAST(ROUND(${e}, 4) AS DECIMAL(24,4))`;

/**
 * Informe "Compras mensuales por proveedor" (solo lectura): total con IVA de las facturas de
 * compra de cada proveedor por mes del año, total anual, % de participación, valor y % ponderado.
 * Igual que custom/informes ComprasGeneralesProveedorApi::_listComprasProveedorInternal: una fila
 * por factura (el total de la cabecera una sola vez aunque tenga varias líneas); la categoría y
 * la exclusión de productos deciden qué facturas cuentan (alguna línea cumple).
 *
 * Corrige Dolibarr: sin filtro de entidad (ahora la del usuario); el tipo de proveedor se pegaba
 * en el SQL (inyección); INNER JOIN con societe_extrafields dejaba por fuera a los proveedores sin
 * esa fila (ahora LEFT JOIN); no excluía las notas crédito de facturas abandonadas, como los demás
 * informes de compras; montos y porcentajes como DECIMAL; los filtros sobre los % filtran por el %
 * (el original los convertía en filtros sobre el total).
 */
@Injectable()
export class ComprasMensualesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoComprasMensuales>,
    entity: number,
    p: ParametrosComprasMensuales,
    o: OpcionesCompras,
  ): Promise<{ filas: CompraMensualFila[]; total: number; totales: TotalesComprasMensuales }> {
    const deProveedor = c.filtros.filter(
      (f): f is FiltroGrilla<CampoProveedor> => f.campo in CAMPOS_PROVEEDOR,
    );
    const deTotales = c.filtros.filter(
      (f): f is FiltroGrilla<CampoTotales> => f.campo in CAMPOS_TOTALES,
    );
    const finales = c.filtros.filter((f) => f.campo === 'porcentajePonderado');
    const total = totalConSigno('f');
    const meses = MESES_CORTOS.map(
      (_, i) => `SUM(CASE WHEN MONTH(f.datef) = ${i + 1} THEN ${total} ELSE 0 END) AS m${i + 1}`,
    ).join(',\n          ');
    const facturas = sql`SELECT ff.rowid, ff.fk_soc, ff.datef, ff.total_ttc, ff.type
        FROM ${t('facture_fourn')} ff
        WHERE ff.fk_statut IN (1, 2) AND ${noNcAbandonadasCompra('ff')} AND ff.entity = ${entity}
          AND ff.datef >= CAST(${`${p.anio}-01-01`} AS DATE)
          AND ff.datef < CAST(${`${p.anio + 1}-01-01`} AS DATE)
          AND EXISTS (SELECT 1 FROM ${t('facture_fourn_det')} fd
            WHERE fd.fk_facture_fourn = ff.rowid
            ${condicionCategoriasProducto(p.categorias, 'fd.fk_product')}
            ${condicionProductosCompras('fd.fk_product', o)})
          ${condicionCentroCostoCompra(p.centrosCosto, o, 'ff')}`;
    const porProveedor = sql`SELECT s.rowid AS id, s.siren AS nit, s.nom AS proveedor,
          ${sql.raw(meses)},
          SUM(${sql.raw(total)}) AS total_anual
        FROM (${facturas}) f
        JOIN ${t('societe')} s ON s.rowid = f.fk_soc
        LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid
        WHERE s.fournisseur = 1 ${condicionTipoProveedor(p.tipoProveedor)}
          AND ${condicionesGrilla(CAMPOS_PROVEEDOR, deProveedor)}
        GROUP BY s.rowid, s.siren, s.nom`;
    const conParticipacion = sql`SELECT g.*,
          CASE WHEN SUM(g.total_anual) OVER () > 0
            THEN g.total_anual / SUM(g.total_anual) OVER () * 100 ELSE 0 END AS pct_part
        FROM (${porProveedor}) g`;
    const conPonderado = sql`SELECT k.*,
          CASE WHEN SUM(k.valor_pond) OVER () > 0
            THEN k.valor_pond / SUM(k.valor_pond) OVER () * 100 ELSE 0 END AS pct_pond
        FROM (SELECT h.*, h.total_anual * h.pct_part / 100 AS valor_pond
              FROM (${conParticipacion}) h
              WHERE ${condicionesGrilla(CAMPOS_TOTALES, deTotales)}) k`;
    const desde = sql`FROM (${conPonderado}) z
        WHERE ${condicionesGrilla(CAMPOS_COMPRAS_MENSUALES, finales)}`;
    const sumas = (sobre: string) =>
      sql.raw(
        [
          ...MESES_CORTOS.map((_, i) => `${D2(`SUM(z.m${i + 1})${sobre}`)} AS sum_m${i + 1}`),
          `${D2(`SUM(z.total_anual)${sobre}`)} AS sum_total`,
          `${D2(`SUM(z.valor_pond)${sobre}`)} AS sum_pond`,
        ].join(', '),
      );
    const pagina = await this.filas(
      sql`SELECT z.id, z.nit, z.proveedor,
            ${sql.raw(MESES_CORTOS.map((_, i) => `${D2(`z.m${i + 1}`)} AS m${i + 1}`).join(', '))},
            ${sql.raw(D2('z.total_anual'))} AS total_anual, ${sql.raw(D4('z.pct_part'))} AS pct_part,
            ${sql.raw(D2('z.valor_pond'))} AS valor_pond, ${sql.raw(D4('z.pct_pond'))} AS pct_pond,
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(CAMPOS_COMPRAS_MENSUALES, c.orden, sql`z.total_anual DESC, z.id ASC`, 'z.id ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const resumen =
      pagina[0] ?? (await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} ${desde}`))[0] ?? {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    const porMes = (f: Fila, prefijo: string) =>
      Object.fromEntries(MESES_CORTOS.map((m, i) => [m, cero(f[`${prefijo}${i + 1}`])])) as Record<
        MesCorto,
        string
      >;
    return {
      total: n(resumen.cnt),
      filas: pagina.map((f) => ({
        idProveedor: n(f.id),
        nit: texto(f.nit),
        proveedor: texto(f.proveedor),
        meses: porMes(f, 'm'),
        totalAnual: cero(f.total_anual),
        porcentajeParticipacion: texto(f.pct_part) ?? '0.0000',
        valorPonderado: cero(f.valor_pond),
        porcentajePonderado: texto(f.pct_pond) ?? '0.0000',
      })),
      totales: {
        meses: porMes(resumen, 'sum_m'),
        totalAnual: cero(resumen.sum_total),
        valorPonderado: cero(resumen.sum_pond),
      },
    };
  }
}
