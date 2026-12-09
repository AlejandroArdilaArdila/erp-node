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
import { condicionExcluidos } from '../ventas/filtros-ventas.js';
import type { AgrupacionUtilidad, ParametrosUtilidad } from './filtros-rentabilidad.js';
import { costoRestringidoSql, listaIds, margenSql, type OpcionesMargen } from './margen-sql.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/**
 * Agrupaciones: expresión de agrupación, id, clave, descripción y fecha visibles en la grilla
 * (UtilidadfacturaApi::AGRUPACIONES). Expresiones fijas sobre la tabla de líneas `l`.
 */
const AGRUPACIONES: Record<
  AgrupacionUtilidad,
  { grupo: string; id: string; clave: string; descripcion: string; fecha: string }
> = {
  factura: {
    grupo: 'l.fk_facture',
    id: 'l.fk_facture',
    clave: 'MAX(l.factura)',
    descripcion: 'MAX(l.cliente)',
    fecha: 'MAX(l.fecha)',
  },
  cliente: {
    grupo: 'l.fk_soc',
    id: 'l.fk_soc',
    clave: 'MAX(l.cliente)',
    descripcion: "''",
    fecha: 'NULL',
  },
  producto: {
    grupo: 'l.fk_product',
    id: 'l.fk_product',
    clave: 'MAX(l.prod_ref)',
    descripcion: 'MAX(l.prod_label)',
    fecha: 'NULL',
  },
  categoria: {
    grupo: 'l.fk_categorie',
    id: 'l.fk_categorie',
    clave: 'MAX(l.categoria)',
    descripcion: "''",
    fecha: 'NULL',
  },
  mes: { grupo: 'l.mes', id: 'NULL', clave: 'l.mes', descripcion: "''", fecha: 'NULL' },
};

/** Columnas de la grilla: sobre la tabla ya agrupada `t` (filtros y orden de los totales del grupo). */
export const CAMPOS_UTILIDAD = {
  clave: { sql: 't.clave', tipo: 'texto' },
  descripcion: { sql: 't.descripcion', tipo: 'texto' },
  fecha: { sql: 't.fecha', tipo: 'fecha' },
  facturas: { sql: 't.facturas', tipo: 'numero' },
  venta: { sql: 't.venta', tipo: 'numero' },
  costoProductos: { sql: 't.costo_productos', tipo: 'numero' },
  costosVinculados: { sql: 't.costos_vinculados', tipo: 'numero' },
  utilidad: { sql: 't.utilidad', tipo: 'numero' },
  margen: { sql: 't.margen', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoUtilidad = keyof typeof CAMPOS_UTILIDAD;

export interface UtilidadFila {
  /** Id de la factura, cliente, producto o categoría del grupo; null por mes (o sin categoría). */
  id: number | null;
  /** Ref. de la factura, nombre del cliente, ref. del producto, categoría o mes 'Y-m'. */
  clave: string;
  /** Cliente (por factura) o nombre del producto (por producto); '' en las demás. */
  descripcion: string;
  /** Fecha de la factura 'Y-m-d' (solo por factura). */
  fecha: string | null;
  facturas: number;
  /** Textos decimales con 2 decimales, sin IVA. Las notas crédito restan. */
  venta: string;
  costoProductos: string;
  costosVinculados: string;
  /** venta − costo de productos − costos vinculados. */
  utilidad: string;
  /** En pesos o en % (fórmula de la empresa) según la configuración; null si el % no aplica. */
  margen: string | null;
}

export interface TotalesUtilidad {
  venta: string;
  costoProductos: string;
  costosVinculados: string;
  utilidad: string;
  margen: string | null;
}

const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(24,2))`;

/**
 * Informe "Utilidad real" (solo lectura): por línea de factura, venta − costo de productos −
 * costos vinculados (módulo integros), agrupado por factura, cliente, producto, categoría o mes.
 * Igual que custom/informes UtilidadfacturaApi::listUtilidad. Un costo vinculado a una línea va a
 * esa línea; uno vinculado a la factura se reparte entre sus líneas en proporción a su total_ht
 * (o por partes iguales si la factura suma cero).
 */
@Injectable()
export class UtilidadFacturaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /** WHERE de las líneas: entidad, estado, periodo, cliente, solo con costos y sin excluidos. */
  private donde(entity: number, p: ParametrosUtilidad): SQL {
    return sql`WHERE f.entity = ${entity}
      AND f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
      AND f.datef BETWEEN ${p.fechaDesde} AND ${p.fechaHasta}
      ${p.tercero ? sql`AND f.fk_soc = ${p.tercero}` : sql``}
      ${p.soloConCostos ? sql`AND f.rowid IN (SELECT fk_facture FROM ${t('integros_factura_costo')})` : sql``}
      ${condicionExcluidos()}`;
  }

  async consultar(
    c: ConsultaGrilla<CampoUtilidad>,
    entity: number,
    p: ParametrosUtilidad,
    o: OpcionesMargen,
  ): Promise<{ filas: UtilidadFila[]; total: number; totales: TotalesUtilidad }> {
    const donde = this.donde(entity, p);
    // El costo se calcula solo para los productos de las líneas del informe (como el original:
    // lista fija de ids enteros leídos de la base, nunca texto del usuario).
    const productos = (
      await this.filas(
        sql`SELECT DISTINCT fd.fk_product AS id FROM ${t('facturedet')} fd
            INNER JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
            ${donde} AND fd.fk_product > 0`,
      )
    ).map((f) => n(f.id));
    const costo = costoRestringidoSql(o.fuente, o.columnas, 'pr', listaIds(productos));

    const lineas = sql`SELECT
          f.rowid AS fk_facture, f.ref AS factura, f.datef AS fecha, f.fk_soc, s.nom AS cliente,
          fd.fk_product, COALESCE(pr.ref, '') AS prod_ref, COALESCE(pr.label, '(Línea libre)') AS prod_label,
          cat.fk_categorie, COALESCE(c.label, 'Sin categoría') AS categoria,
          DATE_FORMAT(f.datef, '%Y-%m') AS mes,
          fd.total_ht AS venta,
          IF(f.type = 2, -1, 1) * fd.qty * ${sql.raw(costo.expr)} AS costo_productos,
          COALESCE(cd.total, 0)
            + COALESCE(cg.total * IF(ft.venta <> 0, fd.total_ht / ft.venta, 1 / ft.nlineas), 0) AS costos_vinculados
        FROM ${t('facturedet')} fd
        INNER JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
        INNER JOIN ${t('societe')} s ON s.rowid = f.fk_soc
        LEFT JOIN ${t('product')} pr ON pr.rowid = fd.fk_product
        ${sql.raw(costo.join)}
        LEFT JOIN (SELECT fk_product, MIN(fk_categorie) AS fk_categorie FROM ${t('categorie_product')} GROUP BY fk_product) cat
               ON cat.fk_product = fd.fk_product
        LEFT JOIN ${t('categorie')} c ON c.rowid = cat.fk_categorie
        LEFT JOIN (SELECT fk_facturedet, SUM(total) AS total FROM ${t('integros_factura_costo')}
                   WHERE fk_facturedet IS NOT NULL GROUP BY fk_facturedet) cd ON cd.fk_facturedet = fd.rowid
        LEFT JOIN (SELECT fk_facture, SUM(total) AS total FROM ${t('integros_factura_costo')}
                   WHERE fk_facturedet IS NULL GROUP BY fk_facture) cg ON cg.fk_facture = f.rowid
        LEFT JOIN (SELECT fd2.fk_facture, SUM(fd2.total_ht) AS venta, COUNT(*) AS nlineas
                   FROM ${t('facturedet')} fd2
                   INNER JOIN (SELECT DISTINCT fk_facture FROM ${t('integros_factura_costo')} WHERE fk_facturedet IS NULL) x
                           ON x.fk_facture = fd2.fk_facture
                   GROUP BY fd2.fk_facture) ft ON ft.fk_facture = f.rowid
        ${donde}`;

    const g = AGRUPACIONES[p.agrupacion];
    const costoTotal = 'SUM(l.costo_productos) + SUM(l.costos_vinculados)';
    const agrupado = sql`SELECT
          ${sql.raw(g.id)} AS id, ${sql.raw(g.clave)} AS clave, ${sql.raw(g.descripcion)} AS descripcion,
          ${sql.raw(g.fecha)} AS fecha,
          COUNT(DISTINCT l.fk_facture) AS facturas,
          ROUND(SUM(l.venta), 2) AS venta,
          ROUND(SUM(l.costo_productos), 2) AS costo_productos,
          ROUND(SUM(l.costos_vinculados), 2) AS costos_vinculados,
          ROUND(SUM(l.venta) - SUM(l.costo_productos) - SUM(l.costos_vinculados), 2) AS utilidad,
          ROUND(${sql.raw(margenSql('SUM(l.venta)', costoTotal, o.forma, o.tipoMargen))}, 2) AS margen
        FROM (${lineas}) l
        GROUP BY ${sql.raw(g.grupo)}`;

    // Totales: suma de los valores (redondeados) de los grupos filtrados, como el original; el
    // margen total se calcula sobre esas sumas.
    const sumas = (sobre: string) => {
      const v = `SUM(t.venta)${sobre}`;
      const cp = `SUM(t.costo_productos)${sobre}`;
      const cv = `SUM(t.costos_vinculados)${sobre}`;
      return sql.raw(`${D2(`COALESCE(${v}, 0)`)} AS sum_venta,
        ${D2(`COALESCE(${cp}, 0)`)} AS sum_costo_productos,
        ${D2(`COALESCE(${cv}, 0)`)} AS sum_costos_vinculados,
        ${D2(`COALESCE(SUM(t.utilidad)${sobre}, 0)`)} AS sum_utilidad,
        ${D2(margenSql(`COALESCE(${v}, 0)`, `COALESCE(${cp}, 0) + COALESCE(${cv}, 0)`, o.forma, o.tipoMargen))} AS sum_margen`);
    };
    const desde = sql`FROM (${agrupado}) t WHERE ${condicionesGrilla(CAMPOS_UTILIDAD, c.filtros)}`;
    const predeterminado = p.agrupacion === 'mes' ? 't.clave DESC' : 't.utilidad DESC';
    const pagina = await this.filas(
      sql`SELECT t.id, t.clave, t.descripcion, DATE_FORMAT(t.fecha, '%Y-%m-%d') AS fecha_txt, t.facturas,
            ${sql.raw(D2('t.venta'))} AS venta, ${sql.raw(D2('t.costo_productos'))} AS costo_productos,
            ${sql.raw(D2('t.costos_vinculados'))} AS costos_vinculados, ${sql.raw(D2('t.utilidad'))} AS utilidad,
            ${sql.raw(D2('t.margen'))} AS margen,
            COUNT(*) OVER () AS cnt, ${sumas(' OVER ()')}
          ${desde}
          ORDER BY ${ordenGrilla(CAMPOS_UTILIDAD, c.orden, sql.raw(`${predeterminado}, t.clave ASC, t.id ASC`), 't.clave ASC, t.id ASC')}
          LIMIT ${c.cantidad} OFFSET ${c.desde}`,
    );
    // Página vacía (más allá del final o sin datos): conteo y totales aparte.
    const resumen =
      pagina[0] ?? (await this.filas(sql`SELECT COUNT(*) AS cnt, ${sumas('')} ${desde}`))[0] ?? {};
    const cero = (v: unknown) => texto(v) ?? '0.00';
    return {
      total: n(resumen.cnt),
      filas: pagina.map((f) => ({
        id: f.id === null || f.id === undefined ? null : n(f.id),
        clave: texto(f.clave) ?? '',
        descripcion: texto(f.descripcion) ?? '',
        fecha: texto(f.fecha_txt),
        facturas: n(f.facturas),
        venta: cero(f.venta),
        costoProductos: cero(f.costo_productos),
        costosVinculados: cero(f.costos_vinculados),
        utilidad: cero(f.utilidad),
        margen: texto(f.margen),
      })),
      totales: {
        venta: cero(resumen.sum_venta),
        costoProductos: cero(resumen.sum_costo_productos),
        costosVinculados: cero(resumen.sum_costos_vinculados),
        utilidad: cero(resumen.sum_utilidad),
        margen: texto(resumen.sum_margen),
      },
    };
  }
}
