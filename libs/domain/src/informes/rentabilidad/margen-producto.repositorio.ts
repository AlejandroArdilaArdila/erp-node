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
import { NO_NC_ABANDONADAS, type TipoMargen } from '../costos/costos-sql.js';
import { condicionCategorias, condicionExcluidos } from '../ventas/filtros-ventas.js';
import type { ParametrosMargen } from './filtros-rentabilidad.js';
import {
  costoRestringidoSql,
  type FormaMargen,
  listaIds,
  margenSql,
  type OpcionesMargen,
} from './margen-sql.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

const TIPO =
  "(CASE p.fk_product_type WHEN 0 THEN 'Producto' WHEN 1 THEN 'Servicio' ELSE 'N/A' END)";

/**
 * Columnas de la grilla (expresiones por línea de factura: filtros y orden usan lo mismo que se
 * muestra). Las de compra y margen dependen del costo unitario configurado (`costo`). Notas
 * crédito (f.type = 2): Dolibarr guarda la venta en negativo; la cantidad y el costo se ponen en
 * negativo igual, para que resten (expresionesMargen).
 */
export function camposMargen(costo: string, forma: FormaMargen, tipo: TipoMargen) {
  const compra = `(IF(f.type = 2, -1, 1) * fd.qty * ${costo})`;
  return {
    ref: { sql: 'p.ref', tipo: 'texto' },
    producto: { sql: 'p.label', tipo: 'texto' },
    factura: { sql: 'f.ref', tipo: 'texto' },
    fecha: { sql: 'f.datef', tipo: 'fecha' },
    cliente: { sql: 's.nom', tipo: 'texto' },
    tipo: { sql: TIPO, tipo: 'texto' },
    cantidad: { sql: 'IF(f.type = 2, fd.qty * -1, fd.qty)', tipo: 'numero' },
    tasaIva: { sql: 'fd.tva_tx', tipo: 'numero' },
    precioVenta: { sql: 'fd.total_ht', tipo: 'numero' },
    valorIva: { sql: 'fd.total_tva', tipo: 'numero' },
    precioVentaIva: { sql: '(fd.total_ht + fd.total_tva)', tipo: 'numero' },
    precioCompra: { sql: compra, tipo: 'numero' },
    precioCompraIva: { sql: `(${compra} * (1 + COALESCE(fd.tva_tx, 0) / 100))`, tipo: 'numero' },
    margen: { sql: margenSql('fd.total_ht', compra, forma, tipo), tipo: 'numero' },
  } satisfies Record<string, CampoGrilla>;
}
/** Para validar la consulta de la grilla (los nombres y tipos no dependen del costo). */
export const CAMPOS_MARGEN = camposMargen('0', 'valor', 'utilidad');
export type CampoMargen = keyof typeof CAMPOS_MARGEN;
/** Columnas que necesitan el costo: si se filtra u ordena por ellas no sirve el camino rápido. */
const CAMPOS_CON_COSTO: readonly CampoMargen[] = ['precioCompra', 'precioCompraIva', 'margen'];

export interface MargenProductoFila {
  idLinea: number;
  idFactura: number;
  idProducto: number;
  idTercero: number;
  ref: string;
  producto: string | null;
  factura: string;
  /** 'Producto', 'Servicio' o 'N/A'. */
  tipo: string;
  /** 'Y-m-d' */
  fecha: string | null;
  cliente: string | null;
  /** Textos decimales; las notas crédito restan. Cantidad con 4 decimales, montos con 2. */
  cantidad: string;
  tasaIva: string;
  precioVenta: string;
  valorIva: string;
  precioVentaIva: string;
  /** Cantidad × costo unitario (fuente configurada), sin y con el IVA de la línea. */
  precioCompra: string;
  precioCompraIva: string;
  /** En pesos o en % (fórmula de la empresa) según la configuración; null si el % no aplica. */
  margen: string | null;
}

const D2 = (e: string) => `CAST(ROUND(${e}, 2) AS DECIMAL(24,2))`;
const D4 = (e: string) => `CAST(ROUND(${e}, 4) AS DECIMAL(24,4))`;

/**
 * Informe "Margen por producto" (solo lectura): una fila por línea de factura de producto con
 * venta, IVA, costo y margen. Igual que custom/informes MargenporproductoApi::listMargenPorProducto.
 */
@Injectable()
export class MargenProductoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Corrige Dolibarr: el filtro de categorías era un INNER JOIN con categorie_product, que repetía
   * la línea (y la contaba dos veces) si el producto estaba en dos de las categorías elegidas;
   * ahora es un EXISTS (condicionCategorias).
   */
  private donde(entity: number, p: ParametrosMargen): SQL {
    return sql`WHERE f.entity = ${entity}
      AND f.fk_statut IN (1, 2) AND ${sql.raw(NO_NC_ABANDONADAS('f'))}
      ${condicionExcluidos()}
      AND f.datef BETWEEN ${p.fechaDesde} AND ${p.fechaHasta}
      ${p.tercero ? sql`AND f.fk_soc = ${p.tercero}` : sql``}
      ${p.producto ? sql`AND fd.fk_product = ${p.producto}` : sql``}
      ${
        p.tipos.length
          ? sql`AND p.fk_product_type IN (${sql.join(
              p.tipos.map((x) => sql`${x}`),
              sql`, `,
            )})`
          : sql``
      }
      ${condicionCategorias(p.categorias)}`;
  }

  async consultar(
    c: ConsultaGrilla<CampoMargen>,
    entity: number,
    p: ParametrosMargen,
    o: OpcionesMargen,
  ): Promise<{ filas: MargenProductoFila[]; total: number }> {
    const desdeBase = sql`FROM ${t('facturedet')} fd
        INNER JOIN ${t('facture')} f ON f.rowid = fd.fk_facture
        INNER JOIN ${t('product')} p ON p.rowid = fd.fk_product
        INNER JOIN ${t('societe')} s ON s.rowid = f.fk_soc`;
    const donde = this.donde(entity, p);
    // La expresión del costo es la misma con cualquier lista de productos: solo cambia el JOIN.
    const expr = costoRestringidoSql(o.fuente, o.columnas, 'p', 'IN (0)').expr;
    const campos = camposMargen(expr, o.forma, o.tipoMargen);
    const filtros = condicionesGrilla(campos, c.filtros);
    const orden = ordenGrilla(campos, c.orden, sql`f.datef DESC, fd.rowid DESC`, 'fd.rowid DESC');
    const select = (
      join: string,
      conConteo = false,
    ) => sql`SELECT fd.rowid AS id_linea, f.rowid AS id_factura,
          p.rowid AS id_producto, s.rowid AS id_tercero,
          p.ref, p.label, f.ref AS factura, ${sql.raw(TIPO)} AS tipo,
          DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha, s.nom AS cliente,
          ${sql.raw(D4(campos.cantidad.sql))} AS cantidad, fd.tva_tx AS tasa_iva,
          ${sql.raw(D2(campos.precioVenta.sql))} AS precio_venta,
          ${sql.raw(D2(campos.valorIva.sql))} AS valor_iva,
          ${sql.raw(D2(campos.precioVentaIva.sql))} AS precio_venta_iva,
          ${sql.raw(D2(campos.precioCompra.sql))} AS precio_compra,
          ${sql.raw(D2(campos.precioCompraIva.sql))} AS precio_compra_iva,
          ${sql.raw(D2(campos.margen.sql))} AS margen
          ${conConteo ? sql`, COUNT(*) OVER () AS cnt` : sql``}
        ${desdeBase}
        ${sql.raw(join)}`;

    const usaCosto =
      c.filtros.some((f) => CAMPOS_CON_COSTO.includes(f.campo)) ||
      (c.orden !== null && CAMPOS_CON_COSTO.includes(c.orden.campo));

    let total: number;
    let pagina: Fila[];
    if (!usaCosto) {
      // Camino rápido (como el original): conteo y página sin el costo; el costo se calcula solo
      // para los productos de las líneas de la página.
      const [conteo] = await this.filas(
        sql`SELECT COUNT(*) AS cnt ${desdeBase} ${donde} AND ${filtros}`,
      );
      total = n(conteo?.cnt);
      const ids = await this.filas(
        sql`SELECT fd.rowid AS id, fd.fk_product AS producto ${desdeBase} ${donde} AND ${filtros}
            ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      );
      if (!ids.length) return { total, filas: [] };
      const costo = costoRestringidoSql(
        o.fuente,
        o.columnas,
        'p',
        listaIds(ids.map((f) => n(f.producto))),
      );
      pagina = await this.filas(
        sql`${select(costo.join)} ${donde}
            AND fd.rowid IN (${sql.join(
              ids.map((f) => sql`${n(f.id)}`),
              sql`, `,
            )})
            ORDER BY ${orden}`,
      );
    } else {
      // Filtro u orden por costo o margen: el costo de todos los productos de las líneas del
      // periodo (lista fija de ids), y conteo y página en una sola consulta.
      const productos = (
        await this.filas(sql`SELECT DISTINCT fd.fk_product AS id ${desdeBase} ${donde}`)
      ).map((f) => n(f.id));
      const costo = costoRestringidoSql(o.fuente, o.columnas, 'p', listaIds(productos));
      pagina = await this.filas(
        sql`${select(costo.join, true)}
            ${donde} AND ${filtros}
            ORDER BY ${orden} LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      );
      // Página vacía (más allá del final): conteo aparte.
      const conteo =
        pagina[0] ??
        (
          await this.filas(
            sql`SELECT COUNT(*) AS cnt ${desdeBase} ${sql.raw(costo.join)} ${donde} AND ${filtros}`,
          )
        )[0];
      total = n(conteo?.cnt);
    }
    const cero = (v: unknown) => texto(v) ?? '0.00';
    return {
      total,
      filas: pagina.map((f) => ({
        idLinea: n(f.id_linea),
        idFactura: n(f.id_factura),
        idProducto: n(f.id_producto),
        idTercero: n(f.id_tercero),
        ref: texto(f.ref) ?? '',
        producto: texto(f.label),
        factura: texto(f.factura) ?? '',
        tipo: texto(f.tipo) ?? '',
        fecha: texto(f.fecha),
        cliente: texto(f.cliente),
        cantidad: texto(f.cantidad) ?? '0.0000',
        tasaIva: texto(f.tasa_iva) ?? '0',
        precioVenta: cero(f.precio_venta),
        valorIva: cero(f.valor_iva),
        precioVentaIva: cero(f.precio_venta_iva),
        precioCompra: cero(f.precio_compra),
        precioCompraIva: cero(f.precio_compra_iva),
        margen: texto(f.margen),
      })),
    };
  }
}
