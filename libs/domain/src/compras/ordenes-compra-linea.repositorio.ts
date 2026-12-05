import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { AlcanceFacturasProveedor } from './facturas-proveedor.repositorio.js';
import type { FacturadoProveedor, TarifaProveedor } from './precios-orden-linea.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const lista = (ids: number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Línea (categoría de proveedor) para elegir al crear la orden. */
export interface LineaProveedor {
  id: number;
  nombre: string;
  codigo: string | null;
  idPadre: number | null;
  /** Proveedores activos de la línea. */
  proveedores: number;
}

export interface ProveedorDeLinea {
  id: number;
  nombre: string;
  alias: string | null;
  documento: string | null;
  condicionPago: number | null;
  modoPago: number | null;
}

/** Producto de la grilla de una orden. */
export interface ProductoOrdenLinea {
  id: number;
  ref: string;
  nombre: string;
  codigosBarras: string[];
  /** Tiene la línea de la orden (categoría de proveedor del producto). */
  enLinea: boolean;
  seCompra: boolean;
  servicio: boolean;
  /** Precio de venta sin IVA y con IVA, IVA %: texto decimal. */
  ventaSinIva: string;
  ventaConIva: string;
  iva: string;
}

/** Línea ya guardada en la orden (para precargar la grilla y saber qué actualizar). */
export interface LineaGuardadaOrden {
  id: number;
  idProducto: number;
  cantidad: string;
  /** Precio unitario neto sin IVA (con su descuento aplicado). */
  precioNeto: string;
}

/**
 * Lecturas de la orden de compra por línea: líneas (categorías de proveedor), sus proveedores, los
 * productos de la línea y del proveedor, sus precios con cada proveedor y la tarifa nueva de un
 * producto que el proveedor aún no tenía.
 */
@Injectable()
export class OrdenesCompraLineaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyDb | LegacyTx = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  /** Categorías de proveedor por nombre o código rápido (vacío: todas, hasta 50). */
  async buscarLineas(q: string, entidad: number): Promise<LineaProveedor[]> {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const filtro = q ? sql`AND (c.label LIKE ${patron} OR c.codigo LIKE ${patron})` : sql``;
    const r = await this.filas(
      sql`SELECT c.rowid, c.label, c.codigo, c.fk_parent,
                 (SELECT COUNT(*) FROM ${t('categorie_fournisseur')} cf
                    JOIN ${t('societe')} s ON s.rowid = cf.fk_soc
                   WHERE cf.fk_categorie = c.rowid AND s.fournisseur = 1 AND s.status = 1) AS proveedores
          FROM ${t('categorie')} c
          WHERE c.type = 1 AND c.entity IN (0, ${entidad}) ${filtro}
          ORDER BY (c.codigo = ${q}) DESC, c.label LIMIT 50`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.label) ?? '',
      codigo: texto(f.codigo),
      idPadre: n(f.fk_parent) || null,
      proveedores: n(f.proveedores),
    }));
  }

  async linea(id: number, entidad: number): Promise<LineaProveedor | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, label, codigo, fk_parent FROM ${t('categorie')}
          WHERE rowid = ${id} AND type = 1 AND entity IN (0, ${entidad})`,
    );
    return f
      ? {
          id: n(f.rowid),
          nombre: texto(f.label) ?? '',
          codigo: texto(f.codigo),
          idPadre: n(f.fk_parent) || null,
          proveedores: 0,
        }
      : null;
  }

  /** Proveedores activos de la línea (respetando el alcance del comercial). */
  async proveedoresDeLinea(
    idLinea: number,
    alcance: AlcanceFacturasProveedor,
  ): Promise<ProveedorDeLinea[]> {
    const comercial =
      alcance.comercial === null
        ? sql``
        : sql`AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${alcance.comercial})`;
    const r = await this.filas(
      sql`SELECT s.rowid, s.nom, s.name_alias, s.siren, s.cond_reglement_supplier, s.mode_reglement_supplier
          FROM ${t('categorie_fournisseur')} cf JOIN ${t('societe')} s ON s.rowid = cf.fk_soc
          WHERE cf.fk_categorie = ${idLinea} AND s.fournisseur = 1 AND s.status = 1
            AND s.entity IN (0, ${alcance.entidad}) ${comercial}
          ORDER BY s.nom`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      alias: texto(f.name_alias),
      documento: texto(f.siren),
      condicionPago: n(f.cond_reglement_supplier) || null,
      modoPago: n(f.mode_reglement_supplier) || null,
    }));
  }

  async proveedorEnLinea(tx: LegacyTx, idLinea: number, idProveedor: number): Promise<boolean> {
    const [f] = await this.filas(
      sql`SELECT 1 AS si FROM ${t('categorie_fournisseur')}
          WHERE fk_categorie = ${idLinea} AND fk_soc = ${idProveedor}`,
      tx,
    );
    return !!f;
  }

  /**
   * Productos de la grilla: los que tienen la línea, los que el proveedor tiene en su lista de
   * precios y los que ya están en el documento (la orden o la factura de proveedor). Hasta `limite`.
   */
  async productos(
    a: {
      idProveedor: number;
      idLinea: number | null;
      idOrden?: number;
      idFactura?: number;
      entidad: number;
    },
    limite: number,
  ): Promise<ProductoOrdenLinea[]> {
    const enDocumento =
      a.idFactura !== undefined
        ? sql`EXISTS (SELECT 1 FROM ${t('facture_fourn_det')} d
                      WHERE d.fk_facture_fourn = ${a.idFactura} AND d.fk_product = p.rowid)`
        : sql`EXISTS (SELECT 1 FROM ${t('commande_fournisseurdet')} d
                      WHERE d.fk_commande = ${a.idOrden ?? 0} AND d.fk_product = p.rowid)`;
    const enLinea =
      a.idLinea === null
        ? sql`FALSE`
        : sql`EXISTS (SELECT 1 FROM ${t('erp_categorie_proveedor_producto')} cpp
                      WHERE cpp.fk_product = p.rowid AND cpp.fk_categorie = ${a.idLinea})`;
    const r = await this.filas(
      sql`SELECT p.rowid, p.ref, p.label, p.tobuy, p.fk_product_type,
                 CAST(p.price AS DECIMAL(24,2)) AS venta, CAST(p.price_ttc AS DECIMAL(24,2)) AS venta_ttc,
                 CAST(p.tva_tx AS DECIMAL(7,2)) AS iva, ${enLinea} AS en_linea,
                 (SELECT GROUP_CONCAT(b.barcode ORDER BY b.rowid SEPARATOR '|')
                    FROM ${t('product_barcode')} b WHERE b.fk_product = p.rowid) AS codigos
          FROM ${t('product')} p
          WHERE p.entity IN (0, ${a.entidad})
            AND (${enLinea}
                 OR EXISTS (SELECT 1 FROM ${t('product_fournisseur_price')} pfp
                            WHERE pfp.fk_product = p.rowid AND pfp.fk_soc = ${a.idProveedor}
                              AND pfp.entity IN (0, ${a.entidad}) AND COALESCE(pfp.status, 1) = 1)
                 OR ${enDocumento})
          ORDER BY p.label, p.rowid LIMIT ${limite}`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      codigosBarras: (texto(f.codigos) ?? '').split('|').filter(Boolean),
      enLinea: n(f.en_linea) === 1,
      seCompra: n(f.tobuy) === 1,
      servicio: n(f.fk_product_type) === 1,
      ventaSinIva: texto(f.venta) ?? '0.00',
      ventaConIva: texto(f.venta_ttc) ?? '0.00',
      iva: texto(f.iva) ?? '0.00',
    }));
  }

  /** Un producto suelto para agregarlo a la grilla (búsqueda). */
  async producto(id: number, entidad: number): Promise<ProductoOrdenLinea | null> {
    const r = await this.filas(
      sql`SELECT p.rowid, p.ref, p.label, p.tobuy, p.fk_product_type,
                 CAST(p.price AS DECIMAL(24,2)) AS venta, CAST(p.price_ttc AS DECIMAL(24,2)) AS venta_ttc,
                 CAST(p.tva_tx AS DECIMAL(7,2)) AS iva, 0 AS en_linea,
                 (SELECT GROUP_CONCAT(b.barcode ORDER BY b.rowid SEPARATOR '|')
                    FROM ${t('product_barcode')} b WHERE b.fk_product = p.rowid) AS codigos
          FROM ${t('product')} p WHERE p.rowid = ${id} AND p.entity IN (0, ${entidad})`,
    );
    const f = r[0];
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      nombre: texto(f.label) ?? '',
      codigosBarras: (texto(f.codigos) ?? '').split('|').filter(Boolean),
      enLinea: false,
      seCompra: n(f.tobuy) === 1,
      servicio: n(f.fk_product_type) === 1,
      ventaSinIva: texto(f.venta) ?? '0.00',
      ventaConIva: texto(f.venta_ttc) ?? '0.00',
      iva: texto(f.iva) ?? '0.00',
    };
  }

  /** Tarifas activas de los productos con todos sus proveedores. */
  async tarifas(
    ids: number[],
    entidad: number,
    ej: LegacyDb | LegacyTx = this.db,
  ): Promise<TarifaProveedor[]> {
    if (!ids.length) return [];
    const r = await this.filas(
      sql`SELECT pfp.fk_product, pfp.fk_soc, s.nom, CAST(pfp.unitprice AS DECIMAL(24,8)) AS precio,
                 CAST(COALESCE(pfp.remise_percent, 0) AS CHAR) AS descuento, CAST(pfp.quantity AS CHAR) AS minimo
          FROM ${t('product_fournisseur_price')} pfp JOIN ${t('societe')} s ON s.rowid = pfp.fk_soc
          WHERE pfp.fk_product IN (${lista(ids)}) AND pfp.entity IN (0, ${entidad})
            AND COALESCE(pfp.status, 1) = 1
          ORDER BY pfp.fk_product, pfp.fk_soc, pfp.quantity, pfp.rowid`,
      ej,
    );
    return r.map((f) => ({
      idProducto: n(f.fk_product),
      idProveedor: n(f.fk_soc),
      proveedor: texto(f.nom) ?? '',
      precio: texto(f.precio) ?? '0',
      descuento: texto(f.descuento) ?? '0',
      cantidadMinima: texto(f.minimo) ?? '0',
    }));
  }

  /** Última línea facturada (factura validada o pagada) de cada producto con cada proveedor. */
  async facturados(
    ids: number[],
    entidad: number,
    ej: LegacyDb | LegacyTx = this.db,
  ): Promise<FacturadoProveedor[]> {
    if (!ids.length) return [];
    const r = await this.filas(
      sql`SELECT x.fk_product, x.fk_soc, x.nom, x.precio, x.descuento, x.fecha FROM (
            SELECT d.fk_product, f.fk_soc, s.nom, CAST(d.pu_ht AS DECIMAL(24,8)) AS precio,
                   CAST(COALESCE(d.remise_percent, 0) AS CHAR) AS descuento,
                   DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
                   ROW_NUMBER() OVER (PARTITION BY d.fk_product, f.fk_soc
                                      ORDER BY f.datef DESC, f.rowid DESC, d.rowid DESC) AS orden
            FROM ${t('facture_fourn_det')} d
            JOIN ${t('facture_fourn')} f ON f.rowid = d.fk_facture_fourn
            JOIN ${t('societe')} s ON s.rowid = f.fk_soc
            WHERE d.fk_product IN (${lista(ids)}) AND f.fk_statut > 0 AND f.type = 0
              AND f.entity IN (0, ${entidad}) AND d.qty > 0) x
          WHERE x.orden = 1`,
      ej,
    );
    return r.map((f) => ({
      idProducto: n(f.fk_product),
      idProveedor: n(f.fk_soc),
      proveedor: texto(f.nom) ?? '',
      precio: texto(f.precio) ?? '0',
      descuento: texto(f.descuento) ?? '0',
      fecha: texto(f.fecha) ?? '',
    }));
  }

  /** Líneas de la orden con producto (la primera de cada producto). */
  async lineasGuardadas(
    idOrden: number,
    ej: LegacyDb | LegacyTx = this.db,
  ): Promise<LineaGuardadaOrden[]> {
    const r = await this.filas(
      sql`SELECT d.rowid, d.fk_product, CAST(d.qty AS CHAR) AS qty,
                 CAST(ROUND(d.subprice * (1 - COALESCE(d.remise_percent, 0) / 100), 2) AS CHAR) AS neto
          FROM ${t('commande_fournisseurdet')} d
          WHERE d.fk_commande = ${idOrden} AND d.fk_product IS NOT NULL AND d.fk_product > 0
          ORDER BY d.rang, d.rowid`,
      ej,
    );
    const vistos = new Set<number>();
    const salida: LineaGuardadaOrden[] = [];
    for (const f of r) {
      const idProducto = n(f.fk_product);
      if (vistos.has(idProducto)) continue;
      vistos.add(idProducto);
      salida.push({
        id: n(f.rowid),
        idProducto,
        cantidad: texto(f.qty) ?? '0',
        precioNeto: texto(f.neto) ?? '0',
      });
    }
    return salida;
  }

  /** Línea y descuento global de la orden (columnas propias del ERP). */
  async datosOrden(
    idOrden: number,
    ej: LegacyDb | LegacyTx = this.db,
  ): Promise<{ idLinea: number | null; descuentoGlobal: string | null }> {
    const [f] = await this.filas(
      sql`SELECT erp_fk_linea, CAST(erp_descuento_global AS CHAR) AS descuento
          FROM ${t('commande_fournisseur')} WHERE rowid = ${idOrden}`,
      ej,
    );
    return {
      idLinea: n(f?.erp_fk_linea) || null,
      descuentoGlobal: texto(f?.descuento),
    };
  }

  async guardarDatosOrden(
    tx: LegacyTx,
    idOrden: number,
    d: { idLinea?: number | null; descuentoGlobal?: string | null },
  ): Promise<void> {
    const partes: SQL[] = [];
    if ('idLinea' in d) partes.push(sql`erp_fk_linea = ${d.idLinea ?? null}`);
    if ('descuentoGlobal' in d)
      partes.push(sql`erp_descuento_global = ${d.descuentoGlobal ?? null}`);
    if (!partes.length) return;
    await tx.execute(
      sql`UPDATE ${t('commande_fournisseur')} SET ${sql.join(partes, sql`, `)} WHERE rowid = ${idOrden}`,
    );
  }

  /**
   * Tarifa nueva del proveedor para un producto que no tenía (ProductFournisseur::update_buyprice
   * con cantidad 1, sin descuento), con el IVA del producto.
   */
  async crearTarifa(
    tx: LegacyTx,
    a: {
      idProducto: number;
      idProveedor: number;
      precio: string;
      entidad: number;
      idUsuario: number;
      ahora: string;
    },
  ): Promise<void> {
    const [p] = await this.filas(
      sql`SELECT ref, tva_tx FROM ${t('product')} WHERE rowid = ${a.idProducto}`,
      tx,
    );
    await tx.execute(sql`
      INSERT INTO ${t('product_fournisseur_price')} (entity, datec, fk_product, fk_soc, ref_fourn,
        price, quantity, unitprice, remise_percent, remise, tva_tx, fk_user, info_bits)
      VALUES (${a.entidad}, ${a.ahora}, ${a.idProducto}, ${a.idProveedor}, ${texto(p?.ref) ?? String(a.idProducto)},
        ${a.precio}, 1, ${a.precio}, 0, 0, ${texto(p?.tva_tx) ?? '0'}, ${a.idUsuario}, 0)`);
  }
}
