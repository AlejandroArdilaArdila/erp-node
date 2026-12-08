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
import { NO_NC_ABANDONADAS } from '../costos/costos-sql.js';
import { condicionExcluidos } from './filtros-ventas.js';
import {
  type CategoriaInforme,
  condicionCategoriasCliente,
  condicionTipoCliente,
  type TipoCliente,
} from './ventas-mensuales-cliente.filtros.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

export type ModoComparativo = 'cliente' | 'producto';
export type MetricaComparativo = 'monto' | 'cantidad';

/** Parámetros ya normalizados: años sin repetir de mayor a menor, meses de menor a mayor. */
export interface ParametrosConsultaComparativo {
  modo: ModoComparativo;
  metrica: MetricaComparativo;
  anios: number[];
  meses: number[];
  /** Categorías de CLIENTE. */
  categorias: number[];
  tipoCliente: TipoCliente | null;
}

/** Nombre de la columna del acumulado de un año (y de un mes de ese año). */
export const columnaAnio = (anio: number, mes?: number) =>
  mes === undefined ? `anio${anio}` : `anio${anio}Mes${mes}`;
const sqlAnio = (anio: number, mes?: number) =>
  mes === undefined ? `a_${anio}` : `a_${anio}_${mes}`;

/**
 * Columnas de la grilla para esos años y meses (dinámicas, como en el original): nombre, el
 * acumulado de cada año, el de cada año-mes y, con dos años o más, la variación del más reciente
 * frente al anterior.
 */
export function camposComparativo(anios: number[], meses: number[]): Record<string, CampoGrilla> {
  const campos: Record<string, CampoGrilla> = { nombre: { sql: 'g.nombre_fila', tipo: 'texto' } };
  for (const a of anios) {
    campos[columnaAnio(a)] = { sql: `g.${sqlAnio(a)}`, tipo: 'numero' };
    for (const m of meses)
      campos[columnaAnio(a, m)] = { sql: `g.${sqlAnio(a, m)}`, tipo: 'numero' };
  }
  if (anios.length >= 2) campos.variacion = { sql: 'g.variacion', tipo: 'numero' };
  return campos;
}

export type ComparativoVentasFila = {
  /** Id del cliente o del producto. */
  id: number;
  /** Nombre del cliente o "ref - etiqueta" del producto. */
  nombre: string | null;
  /**
   * % de variación del año más reciente frente al anterior (1 decimal); null = "Nuevo" (sin
   * ventas el año anterior). Solo con dos años o más.
   */
  variacion?: string | null;
} & {
  /** Acumulados (texto decimal, 2 decimales): monto con IVA o cantidad; las notas crédito restan. */
  [columna: `anio${number}`]: string;
} & { [columna: `anio${number}Mes${number}`]: string };

export type TotalesComparativoVentas = { variacion?: string | null } & {
  [columna: `anio${number}`]: string;
} & { [columna: `anio${number}Mes${number}`]: string };

const D2 = (e: string) => `CAST(COALESCE(ROUND(${e}, 2), 0) AS DECIMAL(30,2))`;
/** Variación en % (1 decimal) de `actual` frente a `anterior`; NULL = "Nuevo". */
const VARIACION = (actual: string, anterior: string) =>
  `CASE WHEN ${anterior} <> 0 THEN ROUND((${actual} - ${anterior}) / ${anterior} * 100, 1)
    WHEN ${actual} > 0 THEN NULL ELSE 0 END`;

/**
 * Informe "Comparativo de ventas año vs año" (solo lectura): por cliente o por producto, el
 * monto con IVA o la cantidad vendida en los meses elegidos de cada año elegido, y la variación
 * del año más reciente frente al anterior. Igual que custom/informes
 * ComparativoVentasYvYApi::listVentasComparativo, con los filtros, el orden y la paginación en
 * la base en lugar de en PHP.
 *
 * Corrige Dolibarr: `entity = 1` fijo → la entidad del usuario (la de la factura); montos y
 * variación en float → DECIMAL; en la métrica "cantidad" las notas crédito SUMABAN su cantidad
 * (fd.qty es positiva en una nota crédito) → restan, como en el monto; el pie de la grilla
 * sumaba solo la página visible → `totales` de todas las filas filtradas.
 */
@Injectable()
export class ComparativoVentasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async consultar(
    c: ConsultaGrilla,
    entity: number,
    p: ParametrosConsultaComparativo,
  ): Promise<{
    filas: ComparativoVentasFila[];
    total: number;
    totales: TotalesComparativoVentas;
  }> {
    const { anios, meses } = p;
    const valor =
      p.metrica === 'cantidad'
        ? 'CASE WHEN f.type = 2 THEN -ABS(fd.qty) ELSE fd.qty END'
        : 'CASE WHEN f.type = 2 THEN -ABS(fd.total_ttc) ELSE fd.total_ttc END';
    const columnas: Array<{ campo: string; alias: string; cond: string }> = [];
    for (const a of anios) {
      columnas.push({ campo: columnaAnio(a), alias: sqlAnio(a), cond: `YEAR(f.datef) = ${a}` });
      for (const m of meses) {
        columnas.push({
          campo: columnaAnio(a, m),
          alias: sqlAnio(a, m),
          cond: `YEAR(f.datef) = ${a} AND MONTH(f.datef) = ${m}`,
        });
      }
    }
    const selectColumnas = columnas
      .map((k) => `${D2(`SUM(CASE WHEN ${k.cond} THEN ${valor} ELSE 0 END)`)} AS ${k.alias}`)
      .join(',\n          ');
    const having = anios.map((a) => `${sqlAnio(a)} <> 0`).join(' OR ');
    const desdeAnio = `${Math.min(...anios)}-01-01`;
    const hastaAnio = `${Math.max(...anios) + 1}-01-01`;
    const fuente =
      p.modo === 'producto'
        ? sql`SELECT p.rowid AS fila_id, MAX(CONCAT(p.ref, ' - ', p.label)) AS nombre_fila,
            ${sql.raw(selectColumnas)}
          FROM ${t('product')} p
          JOIN ${t('facturedet')} fd ON fd.fk_product = p.rowid
          JOIN ${t('facture')} f ON f.rowid = fd.fk_facture`
        : sql`SELECT s.rowid AS fila_id, MAX(s.nom) AS nombre_fila,
            ${sql.raw(selectColumnas)}
          FROM ${t('societe')} s
          JOIN ${t('facture')} f ON f.fk_soc = s.rowid
          JOIN ${t('facturedet')} fd ON fd.fk_facture = f.rowid`;
    const agregado = sql`${fuente}
        WHERE f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))} AND f.type IN (0, 2)
          AND f.entity = ${entity}
          ${p.modo === 'cliente' ? sql`AND s.client IN (1, 3)` : sql``}
          AND f.datef >= CAST(${desdeAnio} AS DATE) AND f.datef < CAST(${hastaAnio} AS DATE)
          AND YEAR(f.datef) IN (${sql.raw(anios.join(', '))})
          AND MONTH(f.datef) IN (${sql.raw(meses.join(', '))})
          ${condicionCategoriasCliente(p.categorias, 'f.fk_soc')}
          ${condicionTipoCliente(p.tipoCliente)}
          ${condicionExcluidos()}
        GROUP BY ${sql.raw(p.modo === 'producto' ? 'p.rowid' : 's.rowid')}
        HAVING ${sql.raw(having)}`;
    const hayVariacion = anios.length >= 2;
    const actual = hayVariacion ? `x.${sqlAnio(anios[0])}` : '';
    const anterior = hayVariacion ? `x.${sqlAnio(anios[1])}` : '';
    // Orden de la variación como el original: "Nuevo" (sin año anterior) va de último en el
    // orden ascendente; sin ventas en ninguno de los dos, 0.
    const conVariacion = hayVariacion
      ? sql.raw(`, ${VARIACION(actual, anterior)} AS variacion,
          CASE WHEN ${anterior} <> 0 THEN (${actual} - ${anterior}) / ${anterior}
            WHEN ${actual} > 0 THEN 1e30 ELSE 0 END AS orden_variacion`)
      : sql``;
    const campos = camposComparativo(anios, meses);
    const camposOrden = hayVariacion
      ? { ...campos, variacion: { sql: 'g.orden_variacion', tipo: 'numero' as const } }
      : campos;
    const desde = sql`FROM (SELECT x.*${conVariacion} FROM (${agregado}) x) g
        WHERE ${condicionesGrilla(campos, c.filtros)}`;
    const sumas = (sobre: string) =>
      sql.raw(
        [
          ...columnas.map((k) => `${D2(`SUM(g.${k.alias})${sobre}`)} AS sum_${k.alias}`),
          ...(hayVariacion
            ? [
                `${VARIACION(`SUM(g.${sqlAnio(anios[0])})${sobre}`, `SUM(g.${sqlAnio(anios[1])})${sobre}`)} AS sum_variacion`,
              ]
            : []),
        ].join(', '),
      );
    const pagina = await this.filas(
      sql`SELECT g.fila_id, g.nombre_fila,
            ${sql.raw(columnas.map((k) => `g.${k.alias}`).join(', '))}
            ${hayVariacion ? sql`, g.variacion` : sql``},
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(camposOrden, c.orden, sql`g.nombre_fila ASC, g.fila_id ASC`, 'g.nombre_fila ASC, g.fila_id ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const resumen =
      pagina[0] ?? (await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} ${desde}`))[0] ?? {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    const totales: Record<string, string | null> = {};
    for (const k of columnas) totales[k.campo] = cero(resumen[`sum_${k.alias}`]);
    if (hayVariacion) totales.variacion = texto(resumen.sum_variacion);
    return {
      total: n(resumen.cnt),
      filas: pagina.map((f) => {
        const fila: Record<string, unknown> = { id: n(f.fila_id), nombre: texto(f.nombre_fila) };
        for (const k of columnas) fila[k.campo] = cero(f[k.alias]);
        if (hayVariacion) fila.variacion = texto(f.variacion);
        return fila as ComparativoVentasFila;
      }),
      totales: totales as TotalesComparativoVentas,
    };
  }

  /**
   * Categorías de CLIENTE para el selector (getCategorias del original).
   * Corrige Dolibarr: `entity IN (0, 1)` fijo → la entidad del usuario o la 0 (compartida).
   */
  async categoriasCliente(entity: number): Promise<CategoriaInforme[]> {
    const filas = await this.filas(
      sql`SELECT c.rowid AS id, c.label, c.color FROM ${t('categorie')} c
          WHERE c.type = 2 AND c.entity IN (0, ${entity}) AND c.label IS NOT NULL AND c.label <> ''
          ORDER BY c.label ASC, c.rowid ASC`,
    );
    return filas.map((f) => ({ id: n(f.id), label: texto(f.label) ?? '', color: texto(f.color) }));
  }
}
