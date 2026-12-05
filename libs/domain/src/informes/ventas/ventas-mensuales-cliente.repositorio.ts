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
import { condicionCentroCosto, condicionExcluidos } from './filtros-ventas.js';
import {
  type CategoriaInforme,
  condicionCategoriasLinea,
  condicionTipoCliente,
  type TipoCliente,
} from './ventas-mensuales-cliente.filtros.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Columnas de los meses, en orden (mes 1 = ene). */
export const MESES_VENTAS_MENSUALES = [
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
export type MesVentasMensuales = (typeof MESES_VENTAS_MENSUALES)[number];

const columnaMes = (sobre: string) =>
  Object.fromEntries(
    MESES_VENTAS_MENSUALES.map((m) => [m, { sql: `${sobre}.${m}`, tipo: 'numero' as const }]),
  ) as Record<MesVentasMensuales, CampoGrilla>;

/**
 * Columnas de la grilla (expresiones de la consulta exterior `d`). Los porcentajes y el valor
 * ponderado ordenan por el total, como el original.
 */
export const CAMPOS_VENTAS_MENSUALES_CLIENTE = {
  nit: { sql: 'd.nit', tipo: 'texto' },
  cliente: { sql: 'd.cliente', tipo: 'texto' },
  ...(columnaMes('d') as Record<MesVentasMensuales, { sql: string; tipo: 'numero' }>),
  total: { sql: 'd.total', tipo: 'numero' },
  porcentajeParticipacion: { sql: 'd.total', tipo: 'numero' },
  valorPonderado: { sql: 'd.total', tipo: 'numero' },
  porcentajePonderado: { sql: 'd.total', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoVentasMensualesCliente = keyof typeof CAMPOS_VENTAS_MENSUALES_CLIENTE;

/**
 * Los filtros se aplican en tres momentos, como en el original:
 *  - NIT y cliente, a las líneas (cambian el total general sobre el que se calcula el %);
 *  - meses y total, a los clientes ya sumados (HAVING: no cambian el total general, sí el
 *    ponderado total);
 *  - % de participación, valor ponderado y % ponderado, a las filas ya calculadas.
 */
const FILTROS_LINEA = {
  nit: { sql: 's.siren', tipo: 'texto' },
  cliente: { sql: 's.nom', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
const FILTROS_SUMA = {
  ...columnaMes('b'),
  total: { sql: 'b.total', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
const PCT_PONDERADO =
  'CASE WHEN d.total_ponderado > 0 THEN d.ponderado * 100 / d.total_ponderado ELSE 0 END';
const FILTROS_CALCULO = {
  porcentajeParticipacion: { sql: 'd.participacion', tipo: 'numero' },
  valorPonderado: { sql: 'd.ponderado', tipo: 'numero' },
  porcentajePonderado: { sql: PCT_PONDERADO, tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
const de = <K extends string>(campos: Record<K, CampoGrilla>, filtros: FiltroGrilla[]) =>
  filtros.filter((f): f is FiltroGrilla<K> => f.campo in campos);

export interface ParametrosConsultaMensual {
  /** Periodo [desde, hasta], ambos 'Y-m-d' e incluidos. */
  fechaDesde: string;
  fechaHasta: string;
  categorias: number[];
  tipoCliente: TipoCliente | null;
  centrosCosto: number[];
}

export interface OpcionesVentasMensuales {
  centroCostoActivo: boolean;
  columnaAlmacenVenta: boolean;
}

export type VentaMensualClienteFila = {
  idTercero: number;
  nit: string | null;
  cliente: string | null;
} & Record<MesVentasMensuales, string> & {
    /** Montos con IVA (texto decimal, 2 decimales); las notas crédito restan. */
    total: string;
    /** % del total general (6 decimales). */
    porcentajeParticipacion: string;
    /** total × % de participación (2 decimales). */
    valorPonderado: string;
    /** % del valor ponderado sobre la suma de los ponderados (6 decimales). */
    porcentajePonderado: string;
  };

export type TotalesVentasMensualesCliente = Record<MesVentasMensuales, string> & {
  total: string;
  valorPonderado: string;
};

const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(30,2))`;
const D6 = (e: string) => `CAST(ROUND(${e}, 6) AS DECIMAL(30,6))`;
/** Total con IVA de la línea; notas crédito siempre restan (como el original). */
const VALOR = 'CASE WHEN f.type = 2 THEN -ABS(fd.total_ttc) ELSE fd.total_ttc END';

/**
 * Informe "Ventas mensuales por cliente" (solo lectura): por cliente, el total con IVA de cada mes
 * del periodo, el total, su % de participación, el valor ponderado y el % ponderado. Igual que
 * custom/informes VentasGeneralesClientesApi::listVentasCliente, pero todo en una consulta con
 * funciones de ventana y en DECIMAL.
 *
 * Corrige Dolibarr: no filtraba por entidad (sumaba todas) → la del usuario; montos y % en float
 * → DECIMAL; `JOIN societe_extrafields` dejaba por fuera, sin avisar, las ventas de terceros sin
 * fila de extrafields → solo se exige al filtrar por tipo de cliente.
 */
@Injectable()
export class VentasMensualesClienteRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla<CampoVentasMensualesCliente>,
    entity: number,
    p: ParametrosConsultaMensual,
    o: OpcionesVentasMensuales,
  ): Promise<{
    filas: VentaMensualClienteFila[];
    total: number;
    totales: TotalesVentasMensualesCliente;
  }> {
    const meses = MESES_VENTAS_MENSUALES.map(
      (m, i) => `SUM(CASE WHEN MONTH(f.datef) = ${i + 1} THEN ${VALOR} ELSE 0 END) AS ${m}`,
    ).join(',\n          ');
    // a: un cliente por fila; b: + el total general (antes de los filtros de sumas);
    // c: filtros de sumas, % y ponderado; d: + la suma de los ponderados.
    const a = sql`SELECT s.rowid AS id_tercero, MAX(s.siren) AS nit, MAX(s.nom) AS cliente,
          ${sql.raw(meses)},
          CAST(SUM(${sql.raw(VALOR)}) AS DECIMAL(30,8)) AS total
        FROM ${t('facturedet')} fd
        JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
        JOIN ${t('societe')} s ON s.rowid = f.fk_soc
        WHERE f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
          AND f.entity = ${entity}
          AND f.datef >= CAST(${p.fechaDesde} AS DATE)
          AND f.datef < DATE_ADD(CAST(${p.fechaHasta} AS DATE), INTERVAL 1 DAY)
          ${condicionCategoriasLinea(p.categorias)}
          ${condicionTipoCliente(p.tipoCliente)}
          ${condicionCentroCosto(p.centrosCosto, o.centroCostoActivo, o.columnaAlmacenVenta)}
          ${condicionExcluidos()}
          AND ${condicionesGrilla(FILTROS_LINEA, de(FILTROS_LINEA, c.filtros))}
        GROUP BY s.rowid`;
    const b = sql`SELECT a.*, SUM(a.total) OVER () AS total_general FROM (${a}) a`;
    const cc = sql`SELECT b.*,
          CASE WHEN b.total_general > 0 THEN b.total * 100 / b.total_general ELSE 0 END AS participacion,
          CASE WHEN b.total_general > 0 THEN b.total * b.total / b.total_general ELSE 0 END AS ponderado
        FROM (${b}) b
        WHERE ${condicionesGrilla(FILTROS_SUMA, de(FILTROS_SUMA, c.filtros))}`;
    const desde = sql`FROM (SELECT c.*, SUM(c.ponderado) OVER () AS total_ponderado FROM (${cc}) c) d
        WHERE ${condicionesGrilla(FILTROS_CALCULO, de(FILTROS_CALCULO, c.filtros))}`;
    const sumas = (sobre: string) =>
      sql.raw(
        [...MESES_VENTAS_MENSUALES, 'total', 'ponderado']
          .map((m) => `${D2(`SUM(d.${m})${sobre}`)} AS sum_${m}`)
          .join(', '),
      );
    const pagina = await this.filas(
      sql`SELECT d.id_tercero, d.nit, d.cliente,
            ${sql.raw(MESES_VENTAS_MENSUALES.map((m) => `${D2(`d.${m}`)} AS ${m}`).join(', '))},
            ${sql.raw(D2('d.total'))} AS total,
            ${sql.raw(D6('d.participacion'))} AS participacion,
            ${sql.raw(D2('d.ponderado'))} AS ponderado,
            ${sql.raw(D6(PCT_PONDERADO))} AS pct_ponderado,
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(CAMPOS_VENTAS_MENSUALES_CLIENTE, c.orden, sql`d.total DESC, d.id_tercero ASC`, 'd.id_tercero ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const resumen =
      pagina[0] ?? (await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} ${desde}`))[0] ?? {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    const porMes = (f: Fila, prefijo = '') =>
      Object.fromEntries(
        MESES_VENTAS_MENSUALES.map((m) => [m, cero(f[`${prefijo}${m}`])]),
      ) as Record<MesVentasMensuales, string>;
    return {
      total: n(resumen.cnt),
      filas: pagina.map((f) => ({
        idTercero: n(f.id_tercero),
        nit: texto(f.nit),
        cliente: texto(f.cliente),
        ...porMes(f),
        total: cero(f.total),
        porcentajeParticipacion: texto(f.participacion) ?? '0.000000',
        valorPonderado: cero(f.ponderado),
        porcentajePonderado: texto(f.pct_ponderado) ?? '0.000000',
      })),
      totales: {
        ...porMes(resumen, 'sum_'),
        total: cero(resumen.sum_total),
        valorPonderado: cero(resumen.sum_ponderado),
      },
    };
  }

  /**
   * Categorías de producto que tienen productos (getCategorias del original), por nombre.
   * Corrige Dolibarr: `GROUP BY lcp.fk_categorie` con columnas sin agrupar (ONLY_FULL_GROUP_BY)
   * y sin entidad → EXISTS y la entidad del usuario (o la 0, compartida).
   */
  async categoriasProducto(entity: number): Promise<CategoriaInforme[]> {
    const filas = await this.filas(
      sql`SELECT c.rowid AS id, c.label, c.color FROM ${t('categorie')} c
          WHERE c.type = 0 AND c.entity IN (0, ${entity}) AND c.label IS NOT NULL AND c.label <> ''
            AND EXISTS (SELECT 1 FROM ${t('categorie_product')} cp WHERE cp.fk_categorie = c.rowid)
          ORDER BY c.label ASC, c.rowid ASC`,
    );
    return filas.map((f) => ({ id: n(f.id), label: texto(f.label) ?? '', color: texto(f.color) }));
  }
}
