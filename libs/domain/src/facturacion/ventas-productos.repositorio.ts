import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/**
 * Facturas que cuentan como venta en una ventana de tiempo: validadas o pagadas (no borradores ni
 * abandonadas) y creadas dentro de la ventana, con hora (`datec`, como la exportación de
 * promociones de integros; `datef` es solo el día).
 */
const VENTA = (entity: number, desde: string, hasta: string) =>
  sql`f.fk_statut IN (1, 2) AND f.entity IN (0, ${entity}) AND f.datec >= ${desde} AND f.datec <= ${hasta}`;

/** Unidades: las notas crédito restan. */
const UNIDADES = sql.raw('(CASE WHEN f.type = 2 THEN -ABS(fd.qty) ELSE fd.qty END)');

export interface ResumenVentasProducto {
  idProducto: number;
  /** Textos decimales. Sin las líneas de regalo (special_code 99); las notas crédito restan. */
  unidades: string;
  totalSinImpuestos: string;
  facturas: number;
  /** Unidades entregadas como regalo (líneas special_code 99). */
  regaladas: string;
}

export interface CompraDeProducto {
  idFactura: number;
  factura: string;
  /** 'Y-m-d H:i:s' (creación de la factura). */
  fecha: string | null;
  idTercero: number;
  tercero: string | null;
  documento: string | null;
  idProducto: number;
  cantidad: string;
  totalSinImpuestos: string;
  total: string;
  regalo: boolean;
}

/** Ventas de productos en una ventana de tiempo (resúmenes de promociones y similares). */
@Injectable()
export class VentasProductosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async resumen(
    productos: number[],
    desde: string,
    hasta: string,
    entity: number,
  ): Promise<ResumenVentasProducto[]> {
    if (productos.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT fd.fk_product,
                 CAST(SUM(CASE WHEN fd.special_code <> 99 THEN ${UNIDADES} ELSE 0 END) AS DECIMAL(24,4)) AS unidades,
                 CAST(SUM(CASE WHEN fd.special_code <> 99 THEN fd.total_ht ELSE 0 END) AS DECIMAL(24,2)) AS total,
                 COUNT(DISTINCT CASE WHEN fd.special_code <> 99 THEN f.rowid END) AS facturas,
                 CAST(SUM(CASE WHEN fd.special_code = 99 THEN ${UNIDADES} ELSE 0 END) AS DECIMAL(24,4)) AS regaladas
          FROM ${t('facturedet')} fd
          JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
          WHERE fd.fk_product IN (${lista(productos)}) AND ${VENTA(entity, desde, hasta)}
          GROUP BY fd.fk_product`,
    );
    return filas.map((f) => ({
      idProducto: n(f.fk_product),
      unidades: texto(f.unidades) ?? '0',
      totalSinImpuestos: texto(f.total) ?? '0',
      facturas: n(f.facturas),
      regaladas: texto(f.regaladas) ?? '0',
    }));
  }

  /** Líneas de venta (sin notas crédito) de los productos en la ventana, recientes primero. */
  async compras(
    productos: number[],
    desde: string,
    hasta: string,
    entity: number,
    maximo: number,
  ): Promise<CompraDeProducto[]> {
    if (productos.length === 0) return [];
    const filas = await this.filas(
      sql`SELECT f.rowid AS id_factura, f.ref, DATE_FORMAT(f.datec, '%Y-%m-%d %H:%i:%s') AS fecha,
                 f.fk_soc, s.nom, s.siren, fd.fk_product,
                 CAST(fd.qty AS DECIMAL(24,4)) AS qty, CAST(fd.total_ht AS DECIMAL(24,2)) AS total_ht,
                 CAST(fd.total_ttc AS DECIMAL(24,2)) AS total_ttc, fd.special_code
          FROM ${t('facturedet')} fd
          JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
          LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
          WHERE fd.fk_product IN (${lista(productos)}) AND f.type <> 2 AND ${VENTA(entity, desde, hasta)}
          ORDER BY f.datec DESC, f.rowid DESC, fd.rowid
          LIMIT ${maximo}`,
    );
    return filas.map((f) => ({
      idFactura: n(f.id_factura),
      factura: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      idTercero: n(f.fk_soc),
      tercero: texto(f.nom),
      documento: texto(f.siren),
      idProducto: n(f.fk_product),
      cantidad: texto(f.qty) ?? '0',
      totalSinImpuestos: texto(f.total_ht) ?? '0',
      total: texto(f.total_ttc) ?? '0',
      regalo: n(f.special_code) === 99,
    }));
  }

  /**
   * Clientes distintos que compraron (sin notas crédito ni líneas de regalo) alguno de los
   * productos de cada ventana. Una sola consulta para varias ventanas (JSON_TABLE).
   */
  async compradores(
    ventanas: Array<{ clave: number; productos: number[]; desde: string; hasta: string }>,
    entity: number,
  ): Promise<Map<number, number>> {
    const filasVentana = ventanas.flatMap((v) =>
      v.productos.map((p) => ({ c: v.clave, p, d: v.desde, h: v.hasta })),
    );
    const r = new Map<number, number>();
    if (filasVentana.length === 0) return r;
    const filas = await this.filas(
      sql`SELECT v.c AS clave, COUNT(DISTINCT f.fk_soc) AS n
          FROM JSON_TABLE(${JSON.stringify(filasVentana)}, '$[*]' COLUMNS (
                 c INT PATH '$.c', p INT PATH '$.p', d DATETIME PATH '$.d', h DATETIME PATH '$.h')) v
          JOIN ${t('facturedet')} fd ON fd.fk_product = v.p AND fd.special_code <> 99
          JOIN ${t('facture')} f ON f.rowid = fd.fk_facture AND f.type <> 2 AND f.fk_statut IN (1, 2)
            AND f.entity IN (0, ${entity}) AND f.datec >= v.d AND f.datec <= v.h
          GROUP BY v.c`,
    );
    for (const f of filas) r.set(n(f.clave), n(f.n));
    return r;
  }
}
