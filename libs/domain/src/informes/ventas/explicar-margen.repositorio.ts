import { type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import {
  type ColumnasCosto,
  margenPctSql,
  NO_NC_ABANDONADAS,
  type TipoMargen,
} from '../costos/costos-sql.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;

/** Sumas de un conjunto de líneas del producto (todas en texto decimal; fechas 'Y-m-d'). */
export interface SumasExplicacion {
  cantidad: string;
  venta: string;
  ventaConIva: string;
  costo: string;
  lista: string;
  descuentoLinea: string;
  descuentoGlobal: string;
  notasCredito: number;
  facturasDescuentoTotal: number;
  facturasConDescuento: number;
  facturas: number;
  primera: string | null;
  ultima: string | null;
  producto: string;
  cliente: string | null;
}

/** Una línea de las que más bajan la rentabilidad. */
export interface LineaExplicacion {
  idFactura: number;
  factura: string;
  fecha: string;
  notaCredito: boolean;
  cantidad: string;
  precioLista: string;
  descuento: string;
  precioCobrado: string | null;
  costoUnitario: string;
  margen: string | null;
}

export interface DatosExplicacion {
  /** Las líneas del grupo (el cliente, si se pidió); null si no hay ninguna. */
  grupo: SumasExplicacion | null;
  /** Todas las líneas del producto con los mismos filtros (para comparar). */
  promedio: SumasExplicacion | null;
  peores: LineaExplicacion[];
  /** % para el almacén de un producto por cuenta de terceros (pct_participacion), o null. */
  participacion: string | null;
}

export interface ConsultaExplicacion {
  entity: number;
  idProducto: number;
  /** null: todos los clientes. */
  idCliente: number | null;
  desde: string;
  hasta: string;
  /** Los mismos filtros de la grilla (" AND …", alias f, fd y p). */
  filtros: SQL;
  /** Costo unitario de la grilla (alias p y fd) y sus JOINs. */
  costo: { expr: string; join: SQL };
  tipo: TipoMargen;
  columnas: ColumnasCosto;
}

const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const D = (e: string) => `CAST(${e} AS DECIMAL(30,8))`;

// Mismas reglas de signo que la grilla: en nota crédito restan cantidad, venta, IVA y costo. El
// precio de lista va en ABS: en las notas crédito Dolibarr guarda subprice en negativo.
const QN = 'IF(f.type = 2, fd.qty * -1, fd.qty)';
const neto = (c: string) => `IF(f.type = 2 AND fd.${c} > 0, fd.${c} * -1, fd.${c})`;
const HT = neto('total_ht');
const TTC = neto('total_ttc');

/**
 * "¿Cómo se calculó?" (informesExplicarMargen de custom/informes/lib/explicar_margen.lib.php): las
 * sumas de las líneas de un producto (y de un cliente) con el mismo costo, signos y filtros de la
 * grilla, el descuento global de cada factura repartido y las 5 líneas con menor margen.
 *
 * Corrige el original: `f.entity = 1` fijo → la entidad del usuario; fechas como parámetros.
 */
export async function consultarExplicacion(
  db: LegacyDb,
  c: ConsultaExplicacion,
): Promise<DatosExplicacion> {
  const filas = async (q: SQL): Promise<Fila[]> => {
    const [r] = await db.execute(q);
    return r as unknown as Fila[];
  };
  const costo = c.costo.expr;
  // Descuento global de cada factura (líneas de descuento: fk_remise_except o product_type 9),
  // repartido a las líneas del producto en proporción a su valor sin IVA.
  const desde = sql`FROM ${t('facturedet')} fd
    INNER JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
    INNER JOIN ${t('product')} p ON p.rowid = fd.fk_product
    ${c.costo.join}
    LEFT JOIN (
      SELECT fdg.fk_facture,
        -SUM(CASE WHEN fdg.fk_remise_except IS NOT NULL OR fdg.product_type = 9 THEN fdg.total_ht ELSE 0 END) AS desc_global,
        SUM(CASE WHEN fdg.fk_remise_except IS NULL AND fdg.product_type <> 9 THEN fdg.total_ht ELSE 0 END) AS base_global,
        MIN(CASE WHEN fdg.product_type <> 9 AND fdg.fk_remise_except IS NULL THEN COALESCE(fdg.remise_percent, 0) END) AS rem_min,
        MAX(CASE WHEN fdg.product_type <> 9 AND fdg.fk_remise_except IS NULL THEN COALESCE(fdg.remise_percent, 0) END) AS rem_max
      FROM ${t('facturedet')} fdg
      WHERE fdg.fk_facture IN (SELECT fk_facture FROM ${t('facturedet')} WHERE fk_product = ${c.idProducto})
      GROUP BY fdg.fk_facture
    ) dg ON dg.fk_facture = f.rowid`;
  const where = sql`WHERE f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
    AND f.entity = ${c.entity}
    AND fd.fk_product = ${c.idProducto}
    AND f.datef BETWEEN ${c.desde} AND ${c.hasta}
    ${c.filtros}`;
  const delCliente = c.idCliente ? sql`AND f.fk_soc = ${c.idCliente}` : sql``;
  const agregados = sql.raw(`
    ${D(`SUM(${QN})`)} AS qty,
    ${D(`SUM(${HT})`)} AS venta,
    ${D(`SUM(${TTC})`)} AS venta_ttc,
    ${D(`SUM(${QN} * ${costo})`)} AS costo,
    ${D(`SUM(${QN} * ABS(fd.subprice))`)} AS lista,
    ${D(`SUM(${QN} * ABS(fd.subprice) * COALESCE(fd.remise_percent, 0) / 100)`)} AS desc_linea,
    ${D(`SUM(CASE WHEN dg.base_global > 0 THEN ${HT} * dg.desc_global / dg.base_global ELSE 0 END)`)} AS desc_global,
    COUNT(DISTINCT CASE WHEN f.type = 2 THEN f.rowid END) AS notas_credito,
    COUNT(DISTINCT CASE WHEN fd.remise_percent > 0 AND dg.rem_min = dg.rem_max THEN f.rowid END) AS facturas_desc_total,
    COUNT(DISTINCT CASE WHEN fd.remise_percent > 0 THEN f.rowid END) AS facturas_con_desc,
    COUNT(DISTINCT f.rowid) AS facturas,
    DATE_FORMAT(MIN(f.datef), '%Y-%m-%d') AS primera, DATE_FORMAT(MAX(f.datef), '%Y-%m-%d') AS ultima,
    MAX(p.ref) AS ref, MAX(p.label) AS producto`);

  const margenLinea = margenPctSql(HT, `${QN} * ${costo}`, c.tipo);
  const [grupo, promedio, peores, participacion] = await Promise.all([
    filas(sql`SELECT ${agregados}, MAX(s.nom) AS cliente ${desde}
      LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc ${where} ${delCliente}`),
    filas(sql`SELECT ${agregados} ${desde} ${where}`),
    filas(sql`SELECT f.rowid AS id_factura, f.ref AS factura, DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha, f.type,
        ${sql.raw(D(QN))} AS qty, ${sql.raw(D('ABS(fd.subprice)'))} AS precio_lista,
        ${sql.raw(D('COALESCE(fd.remise_percent, 0)'))} AS descuento,
        ${sql.raw(D(`${HT} / NULLIF(${QN}, 0)`))} AS precio_cobrado,
        ${sql.raw(D(costo))} AS costo_unitario,
        CAST(${sql.raw(margenLinea)} AS DECIMAL(24,2)) AS margen
      ${desde} ${where} ${delCliente}
      ORDER BY margen IS NULL, margen ASC, f.rowid ASC, fd.rowid ASC LIMIT 5`),
    c.columnas.producto.has('pct_participacion')
      ? filas(
          sql`SELECT pct_participacion FROM ${t('product_extrafields')} WHERE fk_object = ${c.idProducto}`,
        )
      : Promise.resolve([] as Fila[]),
  ]);

  const sumas = (f: Fila | undefined, conCliente: boolean): SumasExplicacion | null => {
    if (!f) return null;
    const cantidad = texto(f.qty) ?? '0';
    if (Number(cantidad) === 0) return null;
    return {
      cantidad,
      venta: texto(f.venta) ?? '0',
      ventaConIva: texto(f.venta_ttc) ?? '0',
      costo: texto(f.costo) ?? '0',
      lista: texto(f.lista) ?? '0',
      descuentoLinea: texto(f.desc_linea) ?? '0',
      descuentoGlobal: texto(f.desc_global) ?? '0',
      notasCredito: Number(f.notas_credito ?? 0),
      facturasDescuentoTotal: Number(f.facturas_desc_total ?? 0),
      facturasConDescuento: Number(f.facturas_con_desc ?? 0),
      facturas: Number(f.facturas ?? 0),
      primera: texto(f.primera),
      ultima: texto(f.ultima),
      producto: `${texto(f.ref) ?? ''} — ${texto(f.producto) ?? ''}`,
      cliente: conCliente ? texto(f.cliente) : null,
    };
  };
  const pct = Number(participacion[0]?.pct_participacion ?? 0);
  return {
    grupo: sumas(grupo[0], !!c.idCliente),
    promedio: sumas(promedio[0], false),
    peores: peores.map((l) => ({
      idFactura: Number(l.id_factura),
      factura: texto(l.factura) ?? '',
      fecha: texto(l.fecha) ?? '',
      notaCredito: Number(l.type) === 2,
      cantidad: texto(l.qty) ?? '0',
      precioLista: texto(l.precio_lista) ?? '0',
      descuento: texto(l.descuento) ?? '0',
      precioCobrado: texto(l.precio_cobrado),
      costoUnitario: texto(l.costo_unitario) ?? '0',
      margen: texto(l.margen),
    })),
    participacion: pct > 0 ? String(Math.min(pct, 100)) : null,
  };
}
