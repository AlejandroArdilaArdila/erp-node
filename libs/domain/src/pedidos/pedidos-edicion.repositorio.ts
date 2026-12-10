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

/** Línea del pedido para facturar (commandedet con sus campos adicionales de integros). */
export interface LineaPedidoFacturar {
  id: number;
  idProducto: number | null;
  refProducto: string | null;
  etiqueta: string | null;
  descripcion: string;
  codigoIva: string;
  iva: string;
  localtax1: string;
  localtax2: string;
  cantidad: string;
  descuento: string;
  precio: string;
  tipo: number;
  inicio: string | null;
  fin: string | null;
  infoBits: number;
  precioCompra: string;
  idPrecioProveedor: number | null;
  codigoEspecial: number;
  unidad: number | null;
  /** commandedet_extrafields.status = 1: ya salió en una factura. */
  facturada: boolean;
  tipoDescuento: string;
  montoDescuento: string;
}

/** Lo que la ficha usa para facturar: condición y modo de pago (del pedido o del cliente). */
export interface CabeceraPedidoFacturar {
  condicionPago: number | null;
  modoPago: number | null;
  moneda: string | null;
  cliente: string;
}

/** Pedido bloqueado para cambiarlo (FOR UPDATE). */
export interface PedidoBloqueado {
  id: number;
  ref: string;
  refCliente: string | null;
  estado: number;
  facturado: boolean;
  idTercero: number;
  totalConIva: string;
}

/** Evento de la agenda ligado al pedido (ActionComm::create; en la agenda el pedido es 'order'). */
export interface EventoPedido {
  codigo: string;
  etiqueta: string;
  nota: string;
  idPedido: number;
  /** El de la acción lleva el tercero (ActionsAuto); el propio de la auditoría, no. */
  idTercero: number | null;
  idUsuario: number;
  entidad: number;
  ahora: string;
}

/**
 * Cambios de estado del pedido de venta (Commande / CommandeIntegros de integros): validar,
 * volver a borrador, entregar, anular, reabrir, clasificar facturado y eliminar.
 */
@Injectable()
export class PedidosEdicionRepositorio {
  async bloquear(tx: LegacyTx, id: number, entidad: number): Promise<PedidoBloqueado | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, ref, ref_client, fk_statut, facture, fk_soc,
                 CAST(total_ttc AS DECIMAL(24,8)) AS total_ttc
          FROM ${t('commande')} WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      refCliente: texto(f.ref_client),
      estado: n(f.fk_statut),
      facturado: n(f.facture) !== 0,
      idTercero: n(f.fk_soc),
      totalConIva: texto(f.total_ttc) ?? '0',
    };
  }

  async numeroLineas(tx: LegacyTx, id: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('commandedet')} WHERE fk_commande = ${id}`,
    );
    return n(f?.c);
  }

  /**
   * hasProductsOrServices: líneas con productos que mueven stock (2 = solo productos; 1 = también
   * servicios si STOCK_SUPPORTS_SERVICES).
   */
  async lineasConStock(tx: LegacyTx, id: number, conServicios: boolean): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('commandedet')} d
          JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_commande = ${id} ${conServicios ? sql`` : sql`AND p.fk_product_type = 0`}`,
    );
    return n(f?.c);
  }

  /** CommandeIntegros::hasRelatedInvoices: facturas que salieron del pedido. */
  async facturasDelPedido(tx: LegacyTx, id: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('element_element')}
          WHERE fk_source = ${id} AND sourcetype = 'commande' AND targettype = 'facture'`,
    );
    return n(f?.c);
  }

  /** Facturas vinculadas en cualquier sentido (fetchObjectLinked las ve en los dos). */
  async facturasVinculadas(tx: LegacyTx, id: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('element_element')}
          WHERE (fk_source = ${id} AND sourcetype = 'commande' AND targettype = 'facture')
             OR (fk_target = ${id} AND targettype = 'commande' AND sourcetype = 'facture')`,
    );
    return n(f?.c);
  }

  /** Condición y modo de pago del pedido o, si no tiene, los del cliente (card.php validarCrearFactura). */
  async cabeceraFacturar(tx: LegacyTx, id: number): Promise<CabeceraPedidoFacturar> {
    const [f] = await filas(
      tx,
      sql`SELECT c.fk_cond_reglement, c.fk_mode_reglement, c.multicurrency_code,
                 s.cond_reglement, s.mode_reglement, s.nom
          FROM ${t('commande')} c JOIN ${t('societe')} s ON s.rowid = c.fk_soc
          WHERE c.rowid = ${id}`,
    );
    const positivo = (v: unknown) => (n(v) > 0 ? n(v) : null);
    return {
      condicionPago: positivo(f?.fk_cond_reglement) ?? positivo(f?.cond_reglement),
      modoPago: positivo(f?.fk_mode_reglement) ?? positivo(f?.mode_reglement),
      moneda: texto(f?.multicurrency_code),
      cliente: texto(f?.nom) ?? '',
    };
  }

  /** El primer contacto «Cliente» (CUSTOMER, externo) del pedido: liste_contact(-1, 'external'). */
  async contactoCliente(tx: LegacyTx, id: number): Promise<number | null> {
    const [f] = await filas(
      tx,
      sql`SELECT ec.fk_socpeople FROM ${t('element_contact')} ec
          JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact
          WHERE ec.element_id = ${id} AND tc.element = 'commande' AND tc.source = 'external'
            AND tc.code = 'CUSTOMER'
          ORDER BY ec.rowid LIMIT 1`,
    );
    return f ? n(f.fk_socpeople) : null;
  }

  /** Líneas del pedido en el orden de confirmProducts.php (por rowid). */
  async lineasFacturar(tx: LegacyTx, id: number): Promise<LineaPedidoFacturar[]> {
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.fk_product, p.ref AS ref_producto, d.label, d.description,
                 d.vat_src_code, CAST(d.tva_tx AS CHAR) AS tva_tx,
                 CAST(d.localtax1_tx AS CHAR) AS localtax1_tx,
                 CAST(d.localtax2_tx AS CHAR) AS localtax2_tx, CAST(d.qty AS CHAR) AS qty,
                 CAST(d.remise_percent AS CHAR) AS remise_percent,
                 CAST(d.subprice AS DECIMAL(24,8)) AS subprice, d.product_type, d.date_start,
                 d.date_end, d.info_bits, CAST(d.buy_price_ht AS DECIMAL(24,8)) AS buy_price_ht,
                 d.fk_product_fournisseur_price, d.special_code, d.fk_unit,
                 e.status, e.tipo_descuento, CAST(e.monto_descuento AS DECIMAL(24,8)) AS monto
          FROM ${t('commandedet')} d
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          LEFT JOIN ${t('commandedet_extrafields')} e ON e.fk_object = d.rowid
          WHERE d.fk_commande = ${id}
          ORDER BY d.rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      idProducto: n(f.fk_product) > 0 ? n(f.fk_product) : null,
      refProducto: texto(f.ref_producto),
      etiqueta: texto(f.label),
      descripcion: texto(f.description) ?? '',
      codigoIva: texto(f.vat_src_code) ?? '',
      iva: texto(f.tva_tx) ?? '0',
      localtax1: texto(f.localtax1_tx) ?? '0',
      localtax2: texto(f.localtax2_tx) ?? '0',
      cantidad: texto(f.qty) ?? '0',
      descuento: texto(f.remise_percent) ?? '0',
      precio: texto(f.subprice) ?? '0',
      tipo: n(f.product_type),
      inicio: texto(f.date_start),
      fin: texto(f.date_end),
      infoBits: n(f.info_bits),
      precioCompra: texto(f.buy_price_ht) ?? '0',
      idPrecioProveedor:
        n(f.fk_product_fournisseur_price) > 0 ? n(f.fk_product_fournisseur_price) : null,
      codigoEspecial: n(f.special_code),
      unidad: n(f.fk_unit) > 0 ? n(f.fk_unit) : null,
      facturada: n(f.status) === 1,
      tipoDescuento: texto(f.tipo_descuento) ?? '0',
      montoDescuento: texto(f.monto) ?? '0',
    }));
  }

  /**
   * confirmProducts.php: las líneas facturadas quedan con status 1 y la factura (crea la fila de
   * campos adicionales si no existe; fk_object es único).
   */
  async marcarLineasFacturadas(tx: LegacyTx, ids: number[], idFactura: number): Promise<void> {
    for (const id of [...ids].sort((a, b) => a - b)) {
      await tx.execute(
        sql`INSERT INTO ${t('commandedet_extrafields')} (tms, fk_object, import_key, status, fk_facture)
            VALUES (NOW(), ${id}, NULL, 1, ${idFactura})
            ON DUPLICATE KEY UPDATE status = 1, fk_facture = ${idFactura}`,
      );
    }
  }

  /** add_object_linked('order') de la factura: el pedido es el origen. */
  async vincularFactura(tx: LegacyTx, id: number, idFactura: number): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('element_element')} (fk_source, sourcetype, fk_target, targettype)
          VALUES (${id}, 'commande', ${idFactura}, 'facture')`,
    );
  }

  /** Commande::countNbOfShipments. */
  async despachos(tx: LegacyTx, id: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS c FROM ${t('element_element')}
          WHERE fk_source = ${id} AND sourcetype = 'commande' AND targettype = 'shipping'`,
    );
    return n(f?.c);
  }

  /** mod_commande_marbre::getNextValue: PREFIJO + aamm + '-' + consecutivo de 4 cifras. */
  async siguienteRef(
    tx: LegacyTx,
    prefijo: string,
    aamm: string,
    entidad: number,
  ): Promise<string> {
    const desde = prefijo.length + 6;
    const [f] = await filas(
      tx,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM ${desde}) AS SIGNED)) AS maximo FROM ${t('commande')}
          WHERE ref LIKE ${`${prefijo.replace(/[\\%_]/g, (c) => `\\${c}`)}____-%`} AND entity = ${entidad}`,
    );
    const siguiente = n(f?.maximo) + 1;
    const numero = siguiente > 9999 ? String(siguiente) : String(siguiente).padStart(4, '0');
    return `${prefijo}${aamm}-${numero}`;
  }

  async refExiste(tx: LegacyTx, ref: string, entidad: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid FROM ${t('commande')} WHERE ref = ${ref} AND entity = ${entidad} LIMIT 1`,
    );
    return !!f;
  }

  async validar(
    tx: LegacyTx,
    id: number,
    ref: string,
    idUsuario: number,
    ahora: string,
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande')} SET ref = ${ref}, fk_statut = 1, date_valid = ${ahora},
              fk_user_valid = ${idUsuario}, fk_user_modif = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut = 0`,
      )) > 0
    );
  }

  /** Societe::setAsCustomer: cliente; el prospecto queda prospecto/cliente si se permite. */
  async marcarCliente(tx: LegacyTx, idTercero: number, conservarProspecto: boolean) {
    await tx.execute(
      sql`UPDATE ${t('societe')}
          SET client = ${conservarProspecto ? sql`CASE WHEN client IN (2, 3) THEN 3 ELSE 1 END` : sql`1`}
          WHERE rowid = ${idTercero}`,
    );
  }

  async aBorrador(tx: LegacyTx, id: number, idUsuario: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande')} SET fk_statut = 0, fk_user_modif = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut = 1`,
      )) > 0
    );
  }

  async cerrar(tx: LegacyTx, id: number, idUsuario: number, ahora: string): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande')} SET fk_statut = 3, fk_user_cloture = ${idUsuario},
              date_cloture = ${ahora}, fk_user_modif = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut IN (1, 2)`,
      )) > 0
    );
  }

  async anular(tx: LegacyTx, id: number, idUsuario: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande')} SET fk_statut = -1, fk_user_modif = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut = 1`,
      )) > 0
    );
  }

  /** Commande::set_reopen: vuelve a validado y deja de estar facturado. */
  async reabrir(tx: LegacyTx, id: number, idUsuario: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande')} SET fk_statut = 1, facture = 0, fk_user_modif = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut IN (3, -1)`,
      )) > 0
    );
  }

  async facturado(tx: LegacyTx, id: number, valor: boolean): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('commande')} SET facture = ${valor ? 1 : 0}
            WHERE rowid = ${id} AND fk_statut > 0`,
      )) > 0
    );
  }

  /**
   * CommandeIntegros::delete: líneas y sus extras, vínculos, contactos, extras y el pedido. Los
   * archivos (ecm_files y carpeta) los quita el servicio de documentos después del commit.
   */
  async borrar(tx: LegacyTx, id: number): Promise<boolean> {
    await tx.execute(
      sql`DELETE FROM ${t('commandedet_extrafields')}
          WHERE fk_object IN (SELECT rowid FROM ${t('commandedet')} WHERE fk_commande = ${id})`,
    );
    await tx.execute(sql`DELETE FROM ${t('commandedet')} WHERE fk_commande = ${id}`);
    await tx.execute(
      sql`DELETE FROM ${t('element_element')}
          WHERE (fk_source = ${id} AND sourcetype = 'commande')
             OR (fk_target = ${id} AND targettype = 'commande')`,
    );
    await tx.execute(
      sql`DELETE ec FROM ${t('element_contact')} ec
          JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact
          WHERE ec.element_id = ${id} AND tc.element = 'commande'`,
    );
    await tx.execute(sql`DELETE FROM ${t('commande_extrafields')} WHERE fk_object = ${id}`);
    return (await afectadas(tx, sql`DELETE FROM ${t('commande')} WHERE rowid = ${id}`)) > 0;
  }

  async registrarEvento(tx: LegacyTx, e: EventoPedido): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec,
            fk_user_author, fk_user_action, fk_soc, fk_contact, fk_parent, transparency, priority,
            visibility, fulldayevent, percent, location, durationp, label, note, event_paid, status,
            fk_element, elementtype)
          SELECT '(PROV)', ${e.entidad}, ${e.ahora}, ${e.ahora}, ca.id, ${e.codigo}, ${e.ahora},
            ${e.idUsuario}, ${e.idUsuario}, ${e.idTercero}, NULL, 0, 0, 0, 'default', 0, -1, '', 0,
            ${e.etiqueta.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idPedido}, 'order'
          FROM ${t('c_actioncomm')} ca WHERE ca.code = 'AC_OTH_AUTO'`,
    );
    const idEvento = (r as unknown as { insertId: number }).insertId;
    if (!idEvento) return 0;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element,
            answer_status, mandatory, transparency)
          VALUES (${idEvento}, 'user', ${e.idUsuario}, 0, 0, 0)`,
    );
    return idEvento;
  }
}
