import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

async function filas(tx: LegacyTx | LegacyDb, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}
async function afectadas(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { affectedRows: number }).affectedRows;
}

/** Producto para una línea del pedido (Product::fetch + getSellPrice sin niveles de precio). */
export interface ProductoLineaPedido {
  id: number;
  ref: string;
  tipo: number;
  seVende: boolean;
  descripcion: string;
  precio: string;
  precioConIva: string;
  base: 'HT' | 'TTC';
  precioMinimo: string;
  precioMinimoConIva: string;
  iva: string;
  unidad: number | null;
  codigoAduanero: string | null;
  pais: string | null;
  /** stock_reel: el stock de todas las bodegas. */
  stock: string;
}

/** Producto del buscador de la ficha. */
export interface ProductoBuscadoPedido {
  id: number;
  ref: string;
  nombre: string;
  codigoBarras: string | null;
  servicio: boolean;
  iva: string;
  precio: string;
  precioConIva: string;
  base: 'HT' | 'TTC';
  stock: string;
}

/** Línea guardada, con el descuento de integros (tipo_descuento / monto_descuento). */
export interface LineaPedidoGuardada {
  id: number;
  idProducto: number | null;
  tipo: number;
  descripcion: string;
  cantidad: string;
  iva: string;
  descuento: string;
  precioSinIva: string;
  unidad: number | null;
  /** 0 = porcentaje, 1 = monto en pesos sin IVA. */
  tipoDescuento: number;
  montoDescuento: string;
}

/** Valores de una línea a guardar (OrderLine::insert / update), con los totales ya calculados. */
export interface LineaPedidoGuardar {
  idProducto: number | null;
  tipo: number;
  descripcion: string;
  cantidad: string;
  iva: string;
  descuento: string;
  precioSinIva: string;
  /** multicurrency_subprice: el precio sin IVA a 5 decimales (price2num 'MU'). */
  precioMoneda: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  codigoEspecial: number;
  unidad: number | null;
  moneda: string;
}

/**
 * Líneas del pedido de venta (llx_commandedet) como Commande::addline / updateline / deleteLine
 * de Dolibarr 24 con los ajustes de la ficha de integros.
 */
@Injectable()
export class PedidosLineasRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Productos en venta por referencia, nombre o código de barras (el buscador de la ficha). */
  async buscarProductos(q: string, entidad: number): Promise<ProductoBuscadoPedido[]> {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const r = await filas(
      this.db,
      sql`SELECT p.rowid, p.ref, p.label, p.barcode, p.fk_product_type, CAST(p.tva_tx AS CHAR) AS iva,
                 CAST(p.price AS DECIMAL(24,8)) AS price, CAST(p.price_ttc AS DECIMAL(24,8)) AS price_ttc,
                 p.price_base_type, CAST(COALESCE(p.stock, 0) AS DECIMAL(24,8)) AS stock
          FROM ${t('product')} p
          WHERE p.tosell = 1 AND p.entity IN (0, ${entidad})
            AND (p.ref LIKE ${patron} OR p.label LIKE ${patron} OR p.barcode LIKE ${patron})
          ORDER BY p.ref LIMIT 30`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      codigoBarras: texto(f.barcode),
      servicio: n(f.fk_product_type) === 1,
      iva: texto(f.iva) ?? '0',
      precio: texto(f.price) ?? '0',
      precioConIva: texto(f.price_ttc) ?? '0',
      base: texto(f.price_base_type) === 'TTC' ? 'TTC' : 'HT',
      stock: texto(f.stock) ?? '0',
    }));
  }

  async producto(tx: LegacyTx, id: number, entidad: number): Promise<ProductoLineaPedido | null> {
    const [f] = await filas(
      tx,
      sql`SELECT p.rowid, p.ref, p.fk_product_type, p.tosell, p.description,
                 CAST(p.price AS DECIMAL(24,8)) AS price, CAST(p.price_ttc AS DECIMAL(24,8)) AS price_ttc,
                 p.price_base_type, CAST(p.price_min AS DECIMAL(24,8)) AS price_min,
                 CAST(p.price_min_ttc AS DECIMAL(24,8)) AS price_min_ttc, p.tva_tx, p.fk_unit,
                 p.customcode, c.label AS pais, CAST(COALESCE(p.stock, 0) AS DECIMAL(24,8)) AS stock
          FROM ${t('product')} p LEFT JOIN ${t('c_country')} c ON c.rowid = p.fk_country
          WHERE p.rowid = ${id} AND p.entity IN (0, ${entidad})`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      tipo: n(f.fk_product_type),
      seVende: n(f.tosell) === 1,
      descripcion: texto(f.description) ?? '',
      precio: texto(f.price) ?? '0',
      precioConIva: texto(f.price_ttc) ?? '0',
      base: texto(f.price_base_type) === 'TTC' ? 'TTC' : 'HT',
      precioMinimo: texto(f.price_min) ?? '0',
      precioMinimoConIva: texto(f.price_min_ttc) ?? '0',
      iva: texto(f.tva_tx) ?? '0',
      unidad: n(f.fk_unit) || null,
      codigoAduanero: texto(f.customcode),
      pais: texto(f.pais),
      stock: texto(f.stock) ?? '0',
    };
  }

  /** Campos adicionales de línea que existen (tipo_descuento y monto_descuento son de integros). */
  async extrasDeLinea(tx: LegacyTx, entidad: number): Promise<Set<string>> {
    const r = await filas(
      tx,
      sql`SELECT name FROM ${t('extrafields')}
          WHERE elementtype = 'commandedet' AND entity IN (0, ${entidad})
            AND name IN ('tipo_descuento', 'monto_descuento')`,
    );
    return new Set(r.map((f) => texto(f.name) ?? ''));
  }

  async lineas(tx: LegacyTx, id: number, extras: Set<string>): Promise<LineaPedidoGuardada[]> {
    const columnas = [
      extras.has('tipo_descuento') ? sql`e.tipo_descuento` : sql`NULL AS tipo_descuento`,
      extras.has('monto_descuento')
        ? sql`CAST(e.monto_descuento AS DECIMAL(24,8)) AS monto_descuento`
        : sql`NULL AS monto_descuento`,
    ];
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.fk_product, d.product_type, d.description, d.qty, d.tva_tx,
                 d.remise_percent, CAST(d.subprice AS DECIMAL(24,8)) AS subprice, d.fk_unit,
                 ${sql.join(columnas, sql`, `)}
          FROM ${t('commandedet')} d
          LEFT JOIN ${t('commandedet_extrafields')} e ON e.fk_object = d.rowid
          WHERE d.fk_commande = ${id} ORDER BY d.rang, d.rowid`,
    );
    return r.map((l) => ({
      id: n(l.rowid),
      idProducto: n(l.fk_product) || null,
      tipo: n(l.product_type),
      descripcion: texto(l.description) ?? '',
      cantidad: texto(l.qty) ?? '0',
      iva: texto(l.tva_tx) ?? '0',
      descuento: texto(l.remise_percent) ?? '0',
      precioSinIva: texto(l.subprice) ?? '0',
      unidad: n(l.fk_unit) || null,
      tipoDescuento: n(l.tipo_descuento) === 1 ? 1 : 0,
      montoDescuento: texto(l.monto_descuento) ?? '0',
    }));
  }

  /** OrderLine::insert al final (rang = máximo + 1, como addline con rang -1). */
  async insertarLinea(tx: LegacyTx, idPedido: number, l: LineaPedidoGuardar): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('commandedet')} (fk_commande, fk_parent_line, label, description, vat_src_code,
        tva_tx, localtax1_tx, localtax2_tx, localtax1_type, localtax2_type, qty, fk_product,
        product_type, remise_percent, subprice, fk_remise_except, special_code, rang,
        fk_product_fournisseur_price, buy_price_ht, info_bits, total_ht, total_tva,
        total_localtax1, total_localtax2, total_ttc, date_start, date_end, fk_unit,
        ref_ext, fk_multicurrency, multicurrency_code, multicurrency_subprice, multicurrency_total_ht,
        multicurrency_total_tva, multicurrency_total_ttc)
      SELECT ${idPedido}, NULL, NULL, ${l.descripcion}, '', ${l.iva}, 0, 0, '0', '0', ${l.cantidad},
        ${l.idProducto}, ${l.tipo}, ${l.descuento}, ${l.precioSinIva}, NULL, ${l.codigoEspecial},
        COALESCE(MAX(d.rang), 0) + 1, NULL, 0, 0, ${l.totalSinIva}, ${l.totalIva}, 0, 0,
        ${l.totalConIva}, NULL, NULL, ${l.unidad}, '', NULL, ${l.moneda}, ${l.precioMoneda},
        ${l.totalSinIva}, ${l.totalIva}, ${l.totalConIva}
      FROM ${t('commandedet')} d WHERE d.fk_commande = ${idPedido}`);
    return (r as unknown as { insertId: number }).insertId;
  }

  /** OrderLine::update (sin tocar la posición, el precio de compra ni la unidad). */
  async actualizarLinea(
    tx: LegacyTx,
    idPedido: number,
    idLinea: number,
    l: LineaPedidoGuardar,
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commandedet')} SET description = ${l.descripcion}, label = NULL,
              product_type = ${l.tipo}, vat_src_code = '', tva_tx = ${l.iva}, localtax1_tx = 0,
              localtax2_tx = 0, localtax1_type = '0', localtax2_type = '0', qty = ${l.cantidad},
              subprice = ${l.precioSinIva}, remise_percent = ${l.descuento}, price = 0, remise = 0,
              info_bits = 0, total_ht = ${l.totalSinIva}, total_tva = ${l.totalIva},
              total_ttc = ${l.totalConIva}, total_localtax1 = 0, total_localtax2 = 0,
              special_code = ${l.codigoEspecial}, fk_parent_line = NULL, date_start = NULL,
              date_end = NULL, fk_unit = ${l.unidad}, multicurrency_subprice = ${l.precioMoneda},
              multicurrency_total_ht = ${l.totalSinIva}, multicurrency_total_tva = ${l.totalIva},
              multicurrency_total_ttc = ${l.totalConIva}
            WHERE rowid = ${idLinea} AND fk_commande = ${idPedido}`,
      )) > 0
    );
  }

  /** insertExtraFields de la línea: el tipo y el monto del descuento de integros. */
  async guardarDescuento(
    tx: LegacyTx,
    idLinea: number,
    extras: Set<string>,
    d: { tipo: number; monto: string },
  ): Promise<void> {
    const campos: Array<[string, string | number]> = [];
    if (extras.has('tipo_descuento')) campos.push(['tipo_descuento', d.tipo]);
    if (extras.has('monto_descuento')) campos.push(['monto_descuento', d.monto]);
    if (campos.length === 0) return;
    const [existe] = await filas(
      tx,
      sql`SELECT rowid FROM ${t('commandedet_extrafields')} WHERE fk_object = ${idLinea} LIMIT 1`,
    );
    if (existe) {
      await tx.execute(
        sql`UPDATE ${t('commandedet_extrafields')}
            SET ${sql.join(
              campos.map(([c, v]) => sql`${sql.raw(c)} = ${v}`),
              sql`, `,
            )}
            WHERE fk_object = ${idLinea}`,
      );
      return;
    }
    await tx.execute(
      sql`INSERT INTO ${t('commandedet_extrafields')} (fk_object, ${sql.raw(campos.map(([c]) => c).join(', '))})
          VALUES (${idLinea}, ${sql.join(
            campos.map(([, v]) => sql`${v}`),
            sql`, `,
          )})`,
    );
  }

  /** Cantidad que pidieron las preórdenes de la línea (null: no viene de una preorden). */
  async cantidadPreorden(tx: LegacyTx, idLinea: number): Promise<string | null> {
    const [hay] = await filas(
      tx,
      sql`SELECT 1 AS ok FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${`${PREFIJO_LEGADO}integros_precommande_venta_link`}`,
    );
    if (!hay) return null;
    const [f] = await filas(
      tx,
      sql`SELECT CAST(SUM(qty_realizada) AS DECIMAL(24,8)) AS maximo
          FROM ${t('integros_precommande_venta_link')} WHERE fk_commandedet = ${idLinea}`,
    );
    return texto(f?.maximo);
  }

  /** deleteLine: la línea y sus campos adicionales. */
  async borrarLinea(tx: LegacyTx, idPedido: number, idLinea: number): Promise<boolean> {
    await tx.execute(
      sql`DELETE FROM ${t('commandedet_extrafields')} WHERE fk_object = ${idLinea}
            AND fk_object IN (SELECT rowid FROM ${t('commandedet')} WHERE fk_commande = ${idPedido})`,
    );
    return (
      (await afectadas(
        tx,
        sql`DELETE FROM ${t('commandedet')} WHERE rowid = ${idLinea} AND fk_commande = ${idPedido}`,
      )) > 0
    );
  }

  /** line_order(true): posiciones 1..n en el orden actual. */
  async renumerarLineas(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(sql`SET @rang := 0`);
    await tx.execute(
      sql`UPDATE ${t('commandedet')} SET rang = (@rang := @rang + 1)
          WHERE fk_commande = ${id} ORDER BY rang, rowid`,
    );
  }

  /** update_price(1): suma de las líneas que no son opción (special_code 3). */
  async guardarTotales(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('commande')} c
          JOIN (SELECT COALESCE(SUM(total_ht), 0) AS ht, COALESCE(SUM(total_tva), 0) AS tva,
                       COALESCE(SUM(total_ttc), 0) AS ttc
                FROM ${t('commandedet')} WHERE fk_commande = ${id} AND special_code <> 3) s
          SET c.total_ht = s.ht, c.total_tva = s.tva, c.total_ttc = s.ttc, c.localtax1 = 0,
              c.localtax2 = 0, c.multicurrency_total_ht = s.ht, c.multicurrency_total_tva = s.tva,
              c.multicurrency_total_ttc = s.ttc
          WHERE c.rowid = ${id}`,
    );
  }

  /** Moneda del pedido (multicurrency_code). */
  async moneda(tx: LegacyTx, id: number): Promise<string | null> {
    const [f] = await filas(
      tx,
      sql`SELECT multicurrency_code FROM ${t('commande')} WHERE rowid = ${id}`,
    );
    return texto(f?.multicurrency_code);
  }
}
