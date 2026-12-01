import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;

const marcadores = (n: number) => Array.from({ length: n }, () => '?').join(', ');

const COLUMNAS_PROMO = `lip.rowid AS promo_id, lip.code, lip.description, lip.priority,
  lip.discount_type, lip.discount_type_promotion, lip.buy_quantity, lip.discount, lip.discount_with_tax,
  lip.date_start, lip.date_end,
  pp.rowid AS pp_rowid, pp.fk_product, pp.fk_producto_regalo, pp.cantidad_compra,
  pp.cantidad_regalo, pp.cantidad_maxima_regalo, pp.descuento AS pp_descuento`;

/**
 * Vigentes hoy (fecha local): date_start < mañana y date_end >= hoy. apipos
 * usaba `DATE(col) <= hoy` (sin índice); es el mismo resultado.
 */
const VIGENTE = `lip.status = 2 AND lip.discount_type != 4
  AND (lip.date_start IS NULL OR lip.date_start < ?)
  AND (lip.date_end IS NULL OR lip.date_end >= ?)`;

/** Promociones de productos (integros_promociones*). Solo lectura. */
@Injectable()
export class PromocionesRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /** Promos generales (sin clientes ni categorías) vigentes de esos productos. */
  generales(ids: number[], hoy: string, manana: string): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT ${COLUMNAS_PROMO}
       FROM ${P}integros_promociones_products pp
       INNER JOIN ${P}integros_promociones lip ON lip.rowid = pp.fk_prom
       LEFT JOIN ${P}integros_promociones_customers lipc ON lipc.fk_prom = lip.rowid
       LEFT JOIN ${P}integros_promociones_categories lipcat ON lipcat.fk_prom = lip.rowid
       WHERE pp.fk_product IN (${marcadores(ids.length)}) AND ${VIGENTE}
         AND lipc.rowid IS NULL AND lipcat.rowid IS NULL
       ORDER BY pp.rowid`,
      [...ids, manana, hoy],
    );
  }

  /** Promos por categoría de cliente vigentes. */
  deCategoria(ids: number[], idCliente: number, hoy: string, manana: string): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT ${COLUMNAS_PROMO}
       FROM ${P}integros_promociones_products pp
       INNER JOIN ${P}integros_promociones lip ON lip.rowid = pp.fk_prom
       INNER JOIN ${P}integros_promociones_categories lipcat ON lipcat.fk_prom = lip.rowid
       INNER JOIN ${P}categorie_societe cs ON cs.fk_categorie = lipcat.fk_category
       WHERE pp.fk_product IN (${marcadores(ids.length)}) AND cs.fk_soc = ? AND ${VIGENTE}
       ORDER BY pp.rowid`,
      [...ids, idCliente, manana, hoy],
    );
  }

  /** Promos exclusivas del cliente vigentes. */
  exclusivas(ids: number[], idCliente: number, hoy: string, manana: string): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT ${COLUMNAS_PROMO}
       FROM ${P}integros_promociones_products pp
       INNER JOIN ${P}integros_promociones lip ON lip.rowid = pp.fk_prom
       INNER JOIN ${P}integros_promociones_customers lipc ON lipc.fk_prom = lip.rowid
       WHERE pp.fk_product IN (${marcadores(ids.length)}) AND lipc.fk_soc = ? AND ${VIGENTE}
       ORDER BY pp.rowid`,
      [...ids, idCliente, manana, hoy],
    );
  }

  /** Promociones "compra X lleva Y con descuento" (tipo 4). */
  especiales(idPromo: number | null, ahora: string): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT lip.rowid, lip.code, lip.description, lip.priority, lip.status, lip.applies_to,
              lip.date_start, lip.date_end, lip.min_purchase_value, lip.min_product_qty, lip.max_product_qty,
              lip.only_promotion, lip.all_price_levels, lip.price_levels, lip.discount_not_in_min,
              lip.discount_with_tax, lip.receipt_message
       FROM ${P}integros_promociones lip
       WHERE lip.discount_type = 4 AND ${
         idPromo !== null
           ? 'lip.rowid = ?'
           : 'lip.status = 2 AND (lip.date_end IS NULL OR lip.date_end >= ?)'
       }
       ORDER BY lip.priority ASC, lip.rowid DESC`,
      [idPromo ?? ahora],
    );
  }

  productosCompra(ids: number[]): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT pp.fk_prom, p.rowid, p.ref, p.label
       FROM ${P}integros_promociones_products pp
       INNER JOIN ${P}product p ON p.rowid = pp.fk_product
       WHERE pp.fk_prom IN (${marcadores(ids.length)}) ORDER BY p.ref`,
      ids,
    );
  }

  productosDescuento(ids: number[]): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT pd.fk_prom, p.rowid, p.ref, p.label, p.tva_tx, pd.tipo_descuento, pd.descuento, pd.cantidad_maxima, pd.cantidad_minima, pd.aplica_pack
       FROM ${P}integros_promociones_products_descuento pd
       INNER JOIN ${P}product p ON p.rowid = pd.fk_product
       WHERE pd.fk_prom IN (${marcadores(ids.length)}) AND pd.descuento > 0 ORDER BY p.ref`,
      ids,
    );
  }

  clientes(ids: number[]): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT fk_prom, fk_soc FROM ${P}integros_promociones_customers
       WHERE fk_prom IN (${marcadores(ids.length)}) ORDER BY rowid`,
      ids,
    );
  }

  categorias(ids: number[]): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT fk_prom, fk_category FROM ${P}integros_promociones_categories
       WHERE fk_prom IN (${marcadores(ids.length)}) ORDER BY rowid`,
      ids,
    );
  }

  /** Productos distintos de la promoción. */
  async productosDePromocion(idPromo: number): Promise<number[]> {
    const filas = await this.consultas.filas(
      `SELECT DISTINCT fk_product FROM ${P}integros_promociones_products WHERE fk_prom = ?`,
      [idPromo],
    );
    return filas.map((f) => Number(f.fk_product));
  }

  /** Clientes directos de la promoción y los de sus categorías, sin repetir. */
  async clientesDePromocion(idPromo: number): Promise<number[]> {
    const directos = await this.consultas.filas(
      `SELECT fk_soc FROM ${P}integros_promociones_customers WHERE fk_prom = ? ORDER BY rowid`,
      [idPromo],
    );
    const categorias = await this.consultas.filas(
      `SELECT fk_category FROM ${P}integros_promociones_categories WHERE fk_prom = ? ORDER BY rowid`,
      [idPromo],
    );
    const porCategoria =
      categorias.length > 0
        ? await this.consultas.filas(
            `SELECT fk_soc FROM ${P}categorie_societe WHERE fk_categorie IN (${marcadores(categorias.length)})`,
            categorias.map((c) => c.fk_category),
          )
        : [];
    const ids: number[] = [];
    for (const f of [...directos, ...porCategoria]) {
      const id = Number(f.fk_soc) || 0;
      if (!ids.includes(id)) ids.push(id);
    }
    return ids;
  }
}
