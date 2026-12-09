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
import type { ParametrosIngresos } from './filtros-rentabilidad.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;
const idONull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/** Columnas de la grilla: sobre la consulta ya agrupada `t` (se filtra por los totales). */
export const CAMPOS_INGRESOS = {
  comercial: { sql: 't.comercial_name', tipo: 'texto' },
  cliente: { sql: 't.customer_name', tipo: 'texto' },
  facturas: { sql: 't.cant_fact', tipo: 'numero' },
  ingresoSinIva: { sql: 't.income_ht', tipo: 'numero' },
  ingreso: { sql: 't.income', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoIngresos = keyof typeof CAMPOS_INGRESOS;

export interface IngresoClienteFila {
  /** null al agrupar por comercial. */
  idCliente: number | null;
  /** '' al agrupar por comercial. */
  cliente: string;
  /** null si el cliente no tiene comercial asignado o al agrupar solo por cliente. */
  idComercial: number | null;
  /** 'Sin comercial asignado' si no tiene; '' al agrupar solo por cliente. */
  comercial: string;
  /** Facturas estándar (las notas crédito restan del ingreso pero no se cuentan). */
  facturas: number;
  /** Textos decimales con 2 decimales: total con IVA y sin IVA. */
  ingreso: string;
  ingresoSinIva: string;
}

export interface TotalesIngresos {
  ingreso: string;
  ingresoSinIva: string;
  facturas: number;
}

/**
 * Comercial: "nombre apellido", o 'Sin comercial asignado' si el cliente no tiene.
 * Corrige Dolibarr: COALESCE(CONCAT(firstname, ' ', lastname), …) marcaba "sin comercial" a un
 * comercial con nombre o apellido NULL.
 */
const COMERCIAL =
  "IF(u.rowid IS NULL, 'Sin comercial asignado', CONCAT_WS(' ', u.firstname, u.lastname))";
const SUMAS = `SUM(f.total_ttc) AS income, SUM(f.total_ht) AS income_ht, SUM(IF(f.type = 0, 1, 0)) AS cant_fact`;
const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(24,2))`;

/**
 * Informe "Ingresos por cliente" (solo lectura): ingreso con y sin IVA y número de facturas por
 * cliente y comercial, por cliente o por comercial. Igual que custom/informes
 * InformesApi::ingresosPorCliente (_getIngresosClienteData).
 */
@Injectable()
export class IngresosClienteRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Consulta agrupada. Corrige Dolibarr: `f.entity = 1` fijo → la entidad del usuario; y al
   * agrupar solo por cliente ya no se une con los comerciales, que multiplicaba el ingreso y las
   * facturas de un cliente con varios comerciales.
   */
  private agrupada(entity: number, p: ParametrosIngresos): SQL {
    const facturas = sql`INNER JOIN ${t('facture')} f
          ON s.rowid = f.fk_soc
          AND f.entity = ${entity}
          AND f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
          ${p.fechaDesde && p.fechaHasta ? sql`AND f.datef BETWEEN ${p.fechaDesde} AND ${p.fechaHasta}` : sql``}`;
    const comerciales = sql`LEFT JOIN ${t('societe_commerciaux')} sc ON sc.fk_soc = s.rowid
        LEFT JOIN ${t('user')} u ON u.rowid = sc.fk_user`;
    switch (p.agrupacion) {
      case 'comercial':
        return sql`SELECT NULL AS customer_id, '' AS customer_name,
            ${sql.raw(COMERCIAL)} AS comercial_name, u.rowid AS comercial_id, ${sql.raw(SUMAS)}
          FROM ${t('societe')} s ${facturas} ${comerciales}
          GROUP BY u.rowid, u.firstname, u.lastname
          HAVING SUM(f.total_ttc) > 0`;
      case 'cliente':
        return sql`SELECT s.rowid AS customer_id, s.nom AS customer_name,
            '' AS comercial_name, NULL AS comercial_id, ${sql.raw(SUMAS)}
          FROM ${t('societe')} s ${facturas}
          GROUP BY s.rowid, s.nom
          HAVING SUM(f.total_ttc) > 0`;
      default:
        return sql`SELECT s.rowid AS customer_id, s.nom AS customer_name,
            ${sql.raw(COMERCIAL)} AS comercial_name, u.rowid AS comercial_id, ${sql.raw(SUMAS)}
          FROM ${t('societe')} s ${facturas} ${comerciales}
          GROUP BY s.rowid, s.nom, u.rowid, u.firstname, u.lastname
          HAVING SUM(f.total_ttc) > 0`;
    }
  }

  async consultar(
    c: ConsultaGrilla<CampoIngresos>,
    entity: number,
    p: ParametrosIngresos,
  ): Promise<{ filas: IngresoClienteFila[]; total: number; totales: TotalesIngresos }> {
    const desde = sql`FROM (${this.agrupada(entity, p)}) t
        WHERE ${condicionesGrilla(CAMPOS_INGRESOS, c.filtros)}`;
    const sumas = (sobre: string) =>
      sql.raw(`${D2(`COALESCE(SUM(t.income)${sobre}, 0)`)} AS sum_income,
        ${D2(`COALESCE(SUM(t.income_ht)${sobre}, 0)`)} AS sum_income_ht,
        COALESCE(SUM(t.cant_fact)${sobre}, 0) AS sum_cant_fact`);
    const predeterminado =
      p.agrupacion === 'comercial' ? 't.comercial_name ASC' : 't.customer_name ASC';
    const desempate = 't.customer_id ASC, t.comercial_id ASC';
    const pagina = await this.filas(
      sql`SELECT t.customer_id, t.customer_name, t.comercial_id, t.comercial_name, t.cant_fact,
            ${sql.raw(D2('t.income'))} AS income, ${sql.raw(D2('t.income_ht'))} AS income_ht,
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(CAMPOS_INGRESOS, c.orden, sql.raw(`${predeterminado}, ${desempate}`), desempate)}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    const resumen =
      pagina[0] ?? (await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} ${desde}`))[0] ?? {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    return {
      total: Number(resumen.cnt ?? 0),
      filas: pagina.map((f) => ({
        idCliente: idONull(f.customer_id),
        cliente: texto(f.customer_name) ?? '',
        idComercial: idONull(f.comercial_id),
        comercial: texto(f.comercial_name) ?? '',
        facturas: Number(f.cant_fact ?? 0),
        ingreso: cero(f.income),
        ingresoSinIva: cero(f.income_ht),
      })),
      totales: {
        ingreso: cero(resumen.sum_income),
        // Corrige Dolibarr: grand_total_ht nunca se calculaba (siempre 0).
        ingresoSinIva: cero(resumen.sum_income_ht),
        facturas: Number(resumen.sum_cant_fact ?? 0),
      },
    };
  }
}
