import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, type LegacyTx, PREFIJO_LEGADO as P } from '@erp/database';
import { sql, type SQL } from 'drizzle-orm';

type Fila = Record<string, unknown>;
const t = (nombre: string) => sql.raw(`\`${P}${nombre}\``);

async function insertar(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { insertId: number }).insertId;
}

/** Valores de una línea de pedido (llx_commandedet / llx_integros_precommandedet). */
export interface LineaPedido {
  idProducto: number;
  etiqueta?: string | null;
  descripcion: unknown;
  cantidad: number;
  iva: number;
  descuento: number;
  precio: number;
  precioConIva: number;
  totalSinIva: number;
  totalIva: number;
  total: number;
  tipoProducto: number;
  rango: number;
  moneda: string;
}

/** Órdenes de venta (llx_commande) y preórdenes (llx_integros_precommande). */
@Injectable()
export class PedidosRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /** Orden existente del cliente con ese ref_client (la primera), o null. */
  async ordenPorRefCliente(refCliente: string, idCliente: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, ref, fk_statut, total_ht, total_tva, total_ttc FROM ${P}commande
       WHERE ref_client = ? AND fk_soc = ? ORDER BY rowid LIMIT 1`,
      [refCliente, idCliente],
    );
    return f ?? null;
  }

  async crearOrden(
    tx: LegacyTx,
    o: {
      refTemporal: string;
      idCliente: number;
      refCliente: string | null;
      fechaCreacion: string;
      fechaOrden: string;
      idAutor: number;
      notaPrivada: unknown;
      moneda: string;
    },
  ): Promise<number> {
    return insertar(
      tx,
      sql`INSERT INTO ${t('commande')} (ref, entity, fk_soc, ref_client, date_creation, date_commande, fk_user_author,
            fk_statut, note_private, total_ht, total_tva, total_ttc, multicurrency_code, multicurrency_tx)
          VALUES (${o.refTemporal}, 1, ${o.idCliente}, ${o.refCliente}, ${o.fechaCreacion}, ${o.fechaOrden}, ${o.idAutor},
            0, ${o.notaPrivada}, 0, 0, 0, ${o.moneda}, 1)`,
    );
  }

  async crearLineaOrden(tx: LegacyTx, idOrden: number, l: LineaPedido): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('commandedet')} (fk_commande, fk_product, description, qty, tva_tx, remise_percent, price, subprice,
            subprice_ttc, total_ht, total_tva, total_ttc, product_type, rang, multicurrency_code, multicurrency_subprice,
            multicurrency_subprice_ttc, multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc)
          VALUES (${idOrden}, ${l.idProducto}, ${l.descripcion}, ${l.cantidad}, ${l.iva}, ${l.descuento}, ${l.precio}, ${l.precio},
            ${l.precioConIva}, ${l.totalSinIva}, ${l.totalIva}, ${l.total}, ${l.tipoProducto}, ${l.rango}, ${l.moneda}, ${l.precio},
            ${l.precioConIva}, ${l.totalSinIva}, ${l.totalIva}, ${l.total})`,
    );
  }

  async cerrarOrden(
    tx: LegacyTx,
    id: number,
    ref: string,
    totales: { sinIva: number; iva: number; total: number },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('commande')} SET ref = ${ref}, total_ht = ${totales.sinIva}, total_tva = ${totales.iva},
            total_ttc = ${totales.total}, multicurrency_total_ht = ${totales.sinIva},
            multicurrency_total_tva = ${totales.iva}, multicurrency_total_ttc = ${totales.total}
          WHERE rowid = ${id}`,
    );
  }

  /** fk_object de la preorden con ese order_reference (la primera), o null. */
  async preordenPorReferencia(referencia: string): Promise<number | null> {
    const [f] = await this.consultas.filas(
      `SELECT fk_object FROM ${P}integros_precommande_extrafields WHERE order_reference = ? ORDER BY rowid LIMIT 1`,
      [referencia],
    );
    return f ? Number(f.fk_object) : null;
  }

  async crearPreorden(
    tx: LegacyTx,
    p: {
      idCliente: number;
      fechaCreacion: string;
      fechaPedido: string;
      idAutor: number | null;
      notaPrivada: unknown;
      notaPublica: unknown;
      moneda: string;
    },
  ): Promise<number> {
    return insertar(
      tx,
      sql`INSERT INTO ${t('integros_precommande')} (ref, entity, fk_soc, fk_statut, preorder_status, date_creation, date_commande,
            fk_user_author, note_private, note_public, multicurrency_code, multicurrency_tx)
          VALUES ('(tmp)', 1, ${p.idCliente}, 0, 0, ${p.fechaCreacion}, ${p.fechaPedido}, ${p.idAutor}, ${p.notaPrivada},
            ${p.notaPublica}, ${p.moneda}, 1)`,
    );
  }

  async crearLineaPreorden(tx: LegacyTx, idPreorden: number, l: LineaPedido): Promise<number> {
    return insertar(
      tx,
      sql`INSERT INTO ${t('integros_precommandedet')} (fk_precommande, fk_product, label, description, qty, tva_tx, remise_percent,
            price, subprice, subprice_ttc, total_ht, total_tva, total_ttc, product_type, rang, multicurrency_code,
            multicurrency_subprice, multicurrency_subprice_ttc, multicurrency_total_ht, multicurrency_total_tva, multicurrency_total_ttc)
          VALUES (${idPreorden}, ${l.idProducto}, ${l.etiqueta ?? null}, ${l.descripcion}, ${l.cantidad}, ${l.iva}, ${l.descuento},
            ${l.precio}, ${l.precio}, ${l.precioConIva}, ${l.totalSinIva}, ${l.totalIva}, ${l.total}, ${l.tipoProducto}, ${l.rango},
            ${l.moneda}, ${l.precio}, ${l.precioConIva}, ${l.totalSinIva}, ${l.totalIva}, ${l.total})`,
    );
  }

  async cerrarPreorden(
    tx: LegacyTx,
    id: number,
    ref: string,
    totales: { sinIva: number; iva: number; total: number },
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integros_precommande')} SET ref = ${ref}, total_ht = ${totales.sinIva}, total_tva = ${totales.iva},
            total_ttc = ${totales.total}, amount_ht = ${totales.sinIva}, multicurrency_total_ht = ${totales.sinIva},
            multicurrency_total_tva = ${totales.iva}, multicurrency_total_ttc = ${totales.total}
          WHERE rowid = ${id}`,
    );
  }

  async crearExtrafieldsPreorden(
    tx: LegacyTx,
    e: {
      id: number;
      referencia: string;
      origen: string;
      email: string;
      idContacto: number;
      idProveedor: number | null;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integros_precommande_extrafields')} (fk_object, order_reference, origen_orden, customer_email, contact_id, fk_proveedor)
          VALUES (${e.id}, ${e.referencia}, ${e.origen}, ${e.email}, ${e.idContacto}, ${e.idProveedor})`,
    );
  }

  /** Preorden (entity 1) con ese ref, con su fk_proveedor y order_reference, o null. */
  async preordenPorRef(ref: string): Promise<PreordenParaPdf | null> {
    const [f] = await this.consultas.filas(
      `SELECT p.rowid, p.ref, p.fk_soc, p.total_ht, p.total_tva, p.total_ttc,
              e.fk_proveedor, e.order_reference
         FROM ${P}integros_precommande p
         LEFT JOIN ${P}integros_precommande_extrafields e ON e.fk_object = p.rowid
        WHERE p.ref = ? AND p.entity = 1
        ORDER BY p.rowid, e.rowid
        LIMIT 1`,
      [ref],
    );
    if (!f) return null;
    return {
      id: Number(f.rowid),
      ref: String(f.ref),
      idCliente: f.fk_soc === null ? null : Number(f.fk_soc),
      totalSinIva: Number(f.total_ht ?? 0),
      totalIva: Number(f.total_tva ?? 0),
      total: Number(f.total_ttc ?? 0),
      idProveedor: f.fk_proveedor === null ? null : Number(f.fk_proveedor),
      referenciaPedido: (f.order_reference as string | null) ?? null,
    };
  }

  /** Líneas de la preorden por rang. */
  async lineasPreorden(id: number): Promise<LineaPreordenPdf[]> {
    const filas = await this.consultas.filas(
      `SELECT fk_product, description, tva_tx, subprice, qty, total_ht
         FROM ${P}integros_precommandedet WHERE fk_precommande = ? ORDER BY rang, rowid`,
      [id],
    );
    return filas.map((f) => ({
      idProducto: f.fk_product === null ? null : Number(f.fk_product),
      descripcion: (f.description as string | null) ?? null,
      iva: f.tva_tx === null || f.tva_tx === undefined ? '0' : String(f.tva_tx as string | number),
      precio: Number(f.subprice ?? 0),
      cantidad: Number(f.qty ?? 0),
      totalSinIva: Number(f.total_ht ?? 0),
    }));
  }
}

export interface PreordenParaPdf {
  id: number;
  ref: string;
  idCliente: number | null;
  totalSinIva: number;
  totalIva: number;
  total: number;
  idProveedor: number | null;
  referenciaPedido: string | null;
}

export interface LineaPreordenPdf {
  idProducto: number | null;
  descripcion: string | null;
  /** tva_tx tal como viene de la base (DECIMAL): la clave de las tasas distintas. */
  iva: string;
  precio: number;
  cantidad: number;
  totalSinIva: number;
}
