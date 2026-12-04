import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}
async function afectadas(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { affectedRows: number }).affectedRows;
}

/**
 * Despachos de una orden (llx_receptiondet_batch). Dolibarr guarda el tipo de origen como
 * 'supplier_order' u 'order_supplier' según el camino (y vacío en datos migrados): se aceptan
 * todos, como su dispatch.php.
 */
const DE_ORDEN = sql.raw(
  `(rb.element_type IS NULL OR rb.element_type IN ('', 'supplier_order', 'order_supplier'))`,
);

/** Línea de la orden con lo que ya se recibió de ella. */
export interface LineaPorRecibir {
  id: number;
  idProducto: number | null;
  ref: string | null;
  /** 0 producto, 1 servicio. */
  tipo: number;
  cantidad: string;
  recibido: string;
  /** Precio unitario sin IVA (subprice) y descuento %, para el costo de la entrada. */
  precio: string;
  descuento: string;
  /** El producto va por lotes o series (tobatch > 0). */
  porLotes: boolean;
  idAlmacenProducto: number | null;
}

export interface Despacho {
  id: number;
  idLinea: number;
  idProducto: number;
  cantidad: string;
  idAlmacen: number | null;
  /** De una recepción de Dolibarr (módulo Recepción): se deshace desde esa recepción. */
  idRecepcion: number | null;
  comentario: string | null;
}

/**
 * Escritura de pedir, recibir, cancelar, reabrir y clasificar órdenes de compra, como
 * CommandeFournisseur de Dolibarr 24 (commande, dispatchProduct, Livraison, cancel, setStatus,
 * classifyBilled). Todo dentro de la transacción de quien llama; cada cambio de estado exige el
 * estado de origen y devuelve false si otro lo cambió.
 */
@Injectable()
export class OrdenesCompraRecepcionRepositorio {
  /** Métodos de pedido activos (llx_c_input_method). */
  async metodosPedido(
    tx: LegacyTx,
  ): Promise<Array<{ id: number; codigo: string; nombre: string }>> {
    const r = await filas(
      tx,
      sql`SELECT rowid, code, libelle FROM ${t('c_input_method')} WHERE active = 1 ORDER BY rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      codigo: texto(f.code) ?? '',
      nombre: texto(f.libelle) ?? '',
    }));
  }

  /** Método de pedido activo (llx_c_input_method). */
  async metodoPedido(tx: LegacyTx, id: number): Promise<string | null> {
    const [f] = await filas(
      tx,
      sql`SELECT code FROM ${t('c_input_method')} WHERE rowid = ${id} AND active = 1`,
    );
    return f ? (texto(f.code) ?? '') : null;
  }

  async notaPrivada(tx: LegacyTx, id: number): Promise<string> {
    const [f] = await filas(
      tx,
      sql`SELECT note_private FROM ${t('commande_fournisseur')} WHERE rowid = ${id}`,
    );
    return texto(f?.note_private) ?? '';
  }

  /** CommandeFournisseur::commande (solo si sigue aprobada). */
  async pedir(
    tx: LegacyTx,
    id: number,
    p: { fecha: string; metodo: number; notaPrivada: string },
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET fk_statut = 3, fk_input_method = ${p.metodo},
              date_commande = ${p.fecha}, note_private = ${p.notaPrivada}
            WHERE rowid = ${id} AND fk_statut = 2`,
      )) > 0
    );
  }

  /** setStatus / cancel / Livraison: cambia el estado si sigue en el de origen. */
  async cambiarEstado(tx: LegacyTx, id: number, desde: number, a: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET fk_statut = ${a}
            WHERE rowid = ${id} AND fk_statut = ${desde}`,
      )) > 0
    );
  }

  /** action=reopen de la ficha: el estado anterior y sin la marca de facturada. */
  async reabrir(tx: LegacyTx, id: number, desde: number, a: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET fk_statut = ${a}, billed = 0
            WHERE rowid = ${id} AND fk_statut = ${desde}`,
      )) > 0
    );
  }

  /**
   * Fecha en que se recibió completa (date_reception): Dolibarr 24 no la escribe nunca, pero la
   * consulta la muestra. null al dejar de estar completa.
   */
  async fechaRecepcion(tx: LegacyTx, id: number, fecha: string | null): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('commande_fournisseur')} SET date_reception = ${fecha} WHERE rowid = ${id}`,
    );
  }

  /** CommandeFournisseur::classifyBilled (solo si no estaba facturada). */
  async clasificarFacturada(tx: LegacyTx, id: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande_fournisseur')} SET billed = 1
            WHERE rowid = ${id} AND billed = 0 AND fk_statut >= 2 AND fk_statut <> 7`,
      )) > 0
    );
  }

  async facturada(tx: LegacyTx, id: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT billed FROM ${t('commande_fournisseur')} WHERE rowid = ${id}`,
    );
    return n(f?.billed) === 1;
  }

  /** Facturas de proveedor vinculadas a la orden (element_element). */
  async facturasVinculadas(tx: LegacyTx, id: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('element_element')} WHERE sourcetype = 'order_supplier'
            AND fk_source = ${id} AND targettype = 'invoice_supplier'`,
    );
    return n(f?.c);
  }

  /**
   * Líneas de la orden con lo recibido de cada una (SUM de sus despachos; con
   * SUPPLIER_ORDER_USE_DISPATCH_STATUS, solo los aprobados, como calcAndSetStatusDispatch).
   */
  async lineasPorRecibir(
    tx: LegacyTx,
    id: number,
    soloAprobados: boolean,
  ): Promise<LineaPorRecibir[]> {
    const estado = soloAprobados ? sql` AND rb.status = 1` : sql``;
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.fk_product, p.ref, d.product_type, CAST(d.qty AS CHAR) AS qty,
                 CAST(d.subprice AS CHAR) AS subprice, CAST(d.remise_percent AS CHAR) AS remise,
                 COALESCE(p.tobatch, 0) AS tobatch, p.fk_default_warehouse,
                 CAST(COALESCE((SELECT SUM(rb.qty) FROM ${t('receptiondet_batch')} rb
                   WHERE rb.fk_elementdet = d.rowid AND rb.fk_element = ${id} AND ${DE_ORDEN}${estado}), 0) AS CHAR) AS recibido
          FROM ${t('commande_fournisseurdet')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_commande = ${id} ORDER BY d.rang, d.rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      idProducto: n(f.fk_product) || null,
      ref: texto(f.ref),
      tipo: n(f.product_type),
      cantidad: texto(f.qty) ?? '0',
      recibido: texto(f.recibido) ?? '0',
      precio: texto(f.subprice) ?? '0',
      descuento: texto(f.remise) ?? '0',
      porLotes: n(f.tobatch) > 0,
      idAlmacenProducto: n(f.fk_default_warehouse) || null,
    }));
  }

  /**
   * Unidades recibidas por producto (calcAndSetStatusDispatch compara por producto, no por
   * línea). Con SUPPLIER_ORDER_USE_DISPATCH_STATUS, solo los despachos aprobados.
   */
  async recibidoPorProducto(
    tx: LegacyTx,
    id: number,
    soloAprobados: boolean,
  ): Promise<Map<number, string>> {
    const estado = soloAprobados ? sql` AND rb.status = 1` : sql``;
    const r = await filas(
      tx,
      sql`SELECT rb.fk_product, CAST(SUM(rb.qty) AS CHAR) AS qty FROM ${t('receptiondet_batch')} rb
          WHERE rb.fk_element = ${id} AND ${DE_ORDEN}${estado} GROUP BY rb.fk_product`,
    );
    return new Map(r.map((f) => [n(f.fk_product), texto(f.qty) ?? '0']));
  }

  /** CommandeFournisseur::dispatchProduct: la fila del despacho (sin recepción de Dolibarr). */
  async insertarDespacho(
    tx: LegacyTx,
    d: {
      idOrden: number;
      idLinea: number;
      idProducto: number;
      cantidad: string;
      idAlmacen: number;
      idUsuario: number;
      ahora: string;
      estado: 0 | 1;
      comentario: string;
    },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('receptiondet_batch')} (fk_element, fk_product, qty, fk_entrepot, fk_user,
            datec, fk_elementdet, status, comment, eatby, sellby, batch, fk_reception)
          VALUES (${d.idOrden}, ${d.idProducto}, ${d.cantidad}, ${d.idAlmacen}, ${d.idUsuario},
            ${d.ahora}, ${d.idLinea}, ${d.estado}, ${d.comentario}, NULL, NULL, NULL, NULL)`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Un despacho de la orden, bloqueado. */
  async despacho(tx: LegacyTx, idOrden: number, idDespacho: number): Promise<Despacho | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rb.rowid, rb.fk_elementdet, rb.fk_product, CAST(rb.qty AS CHAR) AS qty,
                 rb.fk_entrepot, rb.fk_reception, rb.comment
          FROM ${t('receptiondet_batch')} rb
          WHERE rb.rowid = ${idDespacho} AND rb.fk_element = ${idOrden} AND ${DE_ORDEN} FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      idLinea: n(f.fk_elementdet),
      idProducto: n(f.fk_product),
      cantidad: texto(f.qty) ?? '0',
      idAlmacen: n(f.fk_entrepot) || null,
      idRecepcion: n(f.fk_reception) || null,
      comentario: texto(f.comment),
    };
  }

  /** CommandeFournisseurDispatch::delete (la fila y sus extrafields). */
  async borrarDespacho(tx: LegacyTx, idDespacho: number): Promise<boolean> {
    await tx.execute(
      sql`DELETE FROM ${t('receptiondet_batch_extrafields')} WHERE fk_object = ${idDespacho}`,
    );
    return (
      (await afectadas(
        tx,
        sql`DELETE FROM ${t('receptiondet_batch')} WHERE rowid = ${idDespacho}`,
      )) > 0
    );
  }
}
