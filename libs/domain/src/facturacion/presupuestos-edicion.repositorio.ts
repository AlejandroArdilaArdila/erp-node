import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { opcionesSelectExtra } from '@erp/dolibarr';
import { type SQL, sql } from 'drizzle-orm';
import type { PresupuestoOrigen } from '@erp/domain/pedidos';
import type { DatosFotoPresupuesto, DefinicionExtra, FilaExtra } from './presupuesto-auditoria.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const FECHA = (col: string) => sql.raw(`DATE_FORMAT(${col}, '%Y-%m-%d')`);
const FECHA_HORA = (col: string) => sql.raw(`DATE_FORMAT(${col}, '%Y-%m-%d %H:%i:%s')`);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}
async function afectadas(tx: LegacyTx, consulta: SQL): Promise<number> {
  const [r] = await tx.execute(consulta);
  return (r as unknown as { affectedRows: number }).affectedRows;
}

/** Presupuesto bloqueado para cambiarlo (FOR UPDATE). */
export interface PresupuestoBloqueado {
  id: number;
  ref: string;
  estado: number;
  idTercero: number;
  refCliente: string | null;
  finValidez: string | null;
}

export interface ClientePresupuesto {
  id: number;
  nombre: string;
  condicionPago: number | null;
  modoPago: number | null;
}

/** Producto para una línea: precio de venta (sin listas por cliente: mercaboy no las usa). */
export interface ProductoPresupuesto {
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
}

export interface DatosCrearPresupuesto {
  idCliente: number;
  fecha: string;
  finValidez: string;
  entrega: string | null;
  refCliente: string;
  condicionPago: number | null;
  modoPago: number | null;
  notaPublica: string;
  notaPrivada: string;
  modeloPdf: string;
  moneda: string;
  entidad: number;
  idUsuario: number;
  ahora: string;
}

/** Valores de la línea ya calculados (PropaleLigne::insert / update). */
export interface LineaPresupuestoGuardar {
  idProducto: number | null;
  tipo: number;
  descripcion: string;
  cantidad: string;
  iva: string;
  descuento: string;
  precioSinIva: string;
  /** subprice_ttc: el precio con IVA si se digitó con IVA; 0 si no. */
  precioConIva: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  codigoEspecial: number;
  unidad: number | null;
  moneda: string;
}

/** Línea guardada (para editarla y recalcular totales). */
export interface LineaPresupuestoGuardada {
  id: number;
  idProducto: number | null;
  ref: string | null;
  tipo: number;
  descripcion: string;
  cantidad: string;
  iva: string;
  descuento: string;
  precioSinIva: string;
  precioConIva: string;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  codigoEspecial: number;
  unidad: number | null;
  seVende: boolean;
}

export interface EventoPresupuesto {
  codigo: string;
  etiqueta: string;
  nota: string;
  idPresupuesto: number;
  /** null: el evento propio de la auditoría de integros no lleva tercero. */
  idTercero: number | null;
  idUsuario: number;
  entidad: number;
  ahora: string;
  /** AC_OTH_AUTO (por defecto) o AC_EMAIL (el envío por correo marca el evento como hecho). */
  tipo?: string;
  /** Envío por correo (AC_PROPAL_SENTBYMAIL): campos email_* y contactos destinatarios. */
  correo?: {
    msgid: string;
    de: string;
    para: string;
    copia: string;
    copiaOculta: string;
    asunto: string;
    /** Contactos (socpeople) a los que se envió: fk_contact si es uno y recursos del evento. */
    contactos: number[];
  };
}

/** Columnas de la cabecera que se cambian una por una (los lápices de la ficha). */
export type CampoCabecera =
  | 'datep'
  | 'fin_validite'
  | 'date_livraison'
  | 'ref_client'
  | 'fk_cond_reglement'
  | 'fk_mode_reglement';

const NOMBRE_VINCULO: Record<string, [string, string]> = {
  commande: ['commande', 'Pedido'],
  propal: ['propal', 'Cotización'],
  facture: ['facture', 'Factura'],
  shipping: ['expedition', 'Despacho'],
  remision: ['integros_remision', 'Remisión'],
  order_supplier: ['commande_fournisseur', 'Orden de compra'],
  invoice_supplier: ['facture_fourn', 'Factura de proveedor'],
  supplier_proposal: ['supplier_proposal', 'Cotización de proveedor'],
  fichinter: ['fichinter', 'Intervención'],
  contrat: ['contrat', 'Contrato'],
  reception: ['reception', 'Recepción'],
};

/**
 * Escritura de presupuestos (llx_propal y su detalle), como Propal de Dolibarr 24 desde la ficha
 * de cotizaciones de integros: create, addline/updateline/deleteLine con update_price, set_date,
 * set_echeance, setDeliveryDate, set_ref_client, setPaymentTerms/Methods, update_note, valid,
 * setDraft y delete. Todo dentro de la transacción de quien llama.
 */
@Injectable()
export class PresupuestosEdicionRepositorio {
  async bloquear(tx: LegacyTx, id: number, entidad: number): Promise<PresupuestoBloqueado | null> {
    const [f] = await filas(
      tx,
      sql`SELECT rowid, ref, fk_statut, fk_soc, ref_client, ${FECHA_HORA('fin_validite')} AS fin_validite
          FROM ${t('propal')} WHERE rowid = ${id} AND entity IN (0, ${entidad}) FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      ref: texto(f.ref) ?? '',
      estado: n(f.fk_statut),
      idTercero: n(f.fk_soc),
      refCliente: texto(f.ref_client),
      finValidez: texto(f.fin_validite),
    };
  }

  /** Cliente activo (client 1, 2 o 3) de la empresa; con `comercial`, solo los suyos. */
  async cliente(
    tx: LegacyTx,
    id: number,
    entidad: number,
    comercial: number | null,
  ): Promise<ClientePresupuesto | null> {
    const soloComercial =
      comercial === null
        ? sql``
        : sql` AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc
              WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${comercial})`;
    const [f] = await filas(
      tx,
      sql`SELECT s.rowid, s.nom, s.cond_reglement, s.mode_reglement FROM ${t('societe')} s
          WHERE s.rowid = ${id} AND s.entity IN (0, ${entidad}) AND s.status = 1
            AND s.client IN (1, 2, 3)${soloComercial}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      condicionPago: n(f.cond_reglement) || null,
      modoPago: n(f.mode_reglement) || null,
    };
  }

  /** Nombre del tercero (nom). */
  async nombreTercero(tx: LegacyTx, id: number): Promise<string> {
    const [f] = await filas(tx, sql`SELECT nom FROM ${t('societe')} WHERE rowid = ${id}`);
    return texto(f?.nom) ?? '';
  }

  async condicionPagoExiste(tx: LegacyTx, id: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT 1 AS ok FROM ${t('c_payment_term')} WHERE rowid = ${id} AND active = 1`,
    );
    return !!f;
  }

  async modoPagoExiste(tx: LegacyTx, id: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT 1 AS ok FROM ${t('c_paiement')} WHERE id = ${id} AND active = 1`,
    );
    return !!f;
  }

  async producto(tx: LegacyTx, id: number, entidad: number): Promise<ProductoPresupuesto | null> {
    const [f] = await filas(
      tx,
      sql`SELECT p.rowid, p.ref, p.fk_product_type, p.tosell, p.description,
                 CAST(p.price AS DECIMAL(24,8)) AS price, CAST(p.price_ttc AS DECIMAL(24,8)) AS price_ttc,
                 p.price_base_type, CAST(p.price_min AS DECIMAL(24,8)) AS price_min,
                 CAST(p.price_min_ttc AS DECIMAL(24,8)) AS price_min_ttc, p.tva_tx, p.fk_unit,
                 p.customcode, c.label AS pais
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
    };
  }

  /** Propal::create: inserta con ref '(PROV)' y la cambia por '(PROV<id>)'. */
  async crear(tx: LegacyTx, d: DatosCrearPresupuesto): Promise<{ id: number; ref: string }> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('propal')} (fk_soc, price, total_tva, total_ttc, datep, datec, ref,
        fk_user_author, note_private, note_public, model_pdf, fin_validite, fk_cond_reglement,
        deposit_percent, fk_mode_reglement, fk_account, ref_client, ref_ext, date_livraison,
        fk_shipping_method, fk_warehouse, fk_availability, fk_input_reason, fk_projet, fk_incoterms,
        location_incoterms, entity, fk_multicurrency, multicurrency_code, multicurrency_tx)
      VALUES (${d.idCliente}, 0, 0, 0, ${d.fecha}, ${d.ahora}, '(PROV)', ${d.idUsuario},
        ${d.notaPrivada}, ${d.notaPublica}, ${d.modeloPdf}, ${d.finValidez}, ${d.condicionPago},
        NULL, ${d.modoPago}, NULL, ${d.refCliente}, '', ${d.entrega}, NULL, NULL, 0, 0, NULL, 0, '',
        ${d.entidad}, 0, ${d.moneda}, 1)`);
    const id = (r as unknown as { insertId: number }).insertId;
    const ref = `(PROV${id})`;
    await tx.execute(sql`UPDATE ${t('propal')} SET ref = ${ref} WHERE rowid = ${id}`);
    return { id, ref };
  }

  /** set_date, set_echeance, setDeliveryDate, set_ref_client, setPaymentTerms/Methods. */
  async cambiarCampo(
    tx: LegacyTx,
    id: number,
    campo: CampoCabecera,
    valor: string | number | null,
  ): Promise<void> {
    // setPaymentTerms también deja deposit_percent (sin anticipo: NULL).
    const extra = campo === 'fk_cond_reglement' ? sql`, deposit_percent = NULL` : sql``;
    await tx.execute(
      sql`UPDATE ${t('propal')} SET ${sql.raw(campo)} = ${valor}${extra} WHERE rowid = ${id}`,
    );
  }

  /** update_note: vacía queda NULL y deja quién la modificó. */
  async cambiarNota(
    tx: LegacyTx,
    id: number,
    cual: 'note_public' | 'note_private',
    nota: string | null,
    idUsuario: number,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('propal')} SET ${sql.raw(cual)} = ${nota || null}, fk_user_modif = ${idUsuario}
          WHERE rowid = ${id}`,
    );
  }

  async lineas(tx: LegacyTx, id: number): Promise<LineaPresupuestoGuardada[]> {
    const r = await filas(
      tx,
      sql`SELECT d.rowid, d.fk_product, p.ref, p.tosell, d.product_type, d.description, d.qty,
                 d.tva_tx, d.remise_percent, CAST(d.subprice AS DECIMAL(24,8)) AS subprice,
                 CAST(d.subprice_ttc AS DECIMAL(24,8)) AS subprice_ttc,
                 CAST(d.total_ht AS DECIMAL(24,8)) AS total_ht, CAST(d.total_tva AS DECIMAL(24,8)) AS total_tva,
                 CAST(d.total_ttc AS DECIMAL(24,8)) AS total_ttc, d.special_code, d.fk_unit
          FROM ${t('propaldet')} d LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_propal = ${id} ORDER BY d.rang, d.rowid`,
    );
    return r.map((l) => ({
      id: n(l.rowid),
      idProducto: n(l.fk_product) || null,
      ref: texto(l.ref),
      tipo: n(l.product_type),
      descripcion: texto(l.description) ?? '',
      cantidad: texto(l.qty) ?? '0',
      iva: texto(l.tva_tx) ?? '0',
      descuento: texto(l.remise_percent) ?? '0',
      precioSinIva: texto(l.subprice) ?? '0',
      precioConIva: texto(l.subprice_ttc) ?? '0',
      totalSinIva: texto(l.total_ht) ?? '0',
      totalIva: texto(l.total_tva) ?? '0',
      totalConIva: texto(l.total_ttc) ?? '0',
      codigoEspecial: n(l.special_code),
      unidad: n(l.fk_unit) || null,
      seVende: !l.fk_product || n(l.tosell) === 1,
    }));
  }

  /** PropaleLigne::insert al final (rang = máximo + 1). */
  async insertarLinea(
    tx: LegacyTx,
    idPresupuesto: number,
    l: LineaPresupuestoGuardar,
  ): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('propaldet')} (fk_propal, fk_parent_line, label, description, fk_product,
        product_type, fk_remise_except, qty, vat_src_code, tva_tx, localtax1_tx, localtax2_tx,
        localtax1_type, localtax2_type, subprice, subprice_ttc, remise_percent, info_bits, total_ht,
        total_tva, total_localtax1, total_localtax2, total_ttc, fk_product_fournisseur_price,
        buy_price_ht, special_code, rang, fk_unit, date_start, date_end, fk_multicurrency,
        multicurrency_code, multicurrency_subprice, multicurrency_total_ht, multicurrency_total_tva,
        multicurrency_total_ttc)
      SELECT ${idPresupuesto}, NULL, NULL, ${l.descripcion}, ${l.idProducto}, ${l.tipo}, NULL,
        ${l.cantidad}, '', ${l.iva}, 0, 0, '0', '0', ${l.precioSinIva}, ${l.precioConIva},
        ${l.descuento}, 0, ${l.totalSinIva}, ${l.totalIva}, 0, 0, ${l.totalConIva}, NULL, '0',
        ${l.codigoEspecial}, COALESCE(MAX(d.rang), 0) + 1, ${l.unidad}, NULL, NULL, NULL, ${l.moneda},
        ${l.precioSinIva}, ${l.totalSinIva}, ${l.totalIva}, ${l.totalConIva}
      FROM ${t('propaldet')} d WHERE d.fk_propal = ${idPresupuesto}`);
    return (r as unknown as { insertId: number }).insertId;
  }

  /** PropaleLigne::update (sin tocar la posición, el precio de compra ni la unidad). */
  async actualizarLinea(
    tx: LegacyTx,
    idPresupuesto: number,
    idLinea: number,
    l: LineaPresupuestoGuardar,
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('propaldet')} SET description = ${l.descripcion}, label = NULL,
              product_type = ${l.tipo}, vat_src_code = '', tva_tx = ${l.iva}, localtax1_tx = 0,
              localtax2_tx = 0, localtax1_type = '0', localtax2_type = '0', qty = ${l.cantidad},
              subprice = ${l.precioSinIva}, subprice_ttc = ${l.precioConIva},
              remise_percent = ${l.descuento}, price = 0, remise = 0, info_bits = '0',
              total_ht = ${l.totalSinIva}, total_tva = ${l.totalIva}, total_ttc = ${l.totalConIva},
              total_localtax1 = 0, total_localtax2 = 0, special_code = ${l.codigoEspecial},
              fk_parent_line = NULL, date_start = NULL, date_end = NULL, fk_unit = ${l.unidad},
              multicurrency_subprice = ${l.precioSinIva}, multicurrency_total_ht = ${l.totalSinIva},
              multicurrency_total_tva = ${l.totalIva}, multicurrency_total_ttc = ${l.totalConIva}
            WHERE rowid = ${idLinea} AND fk_propal = ${idPresupuesto}`,
      )) > 0
    );
  }

  /**
   * integrosPropalLineaPrecisionCompleta: el precio sin IVA y el descuento con todos sus decimales
   * (el núcleo los guarda redondeados aunque calculó los totales con los valores completos).
   */
  async precisionCompleta(
    tx: LegacyTx,
    idLinea: number,
    valores: { precio?: string; descuento?: string },
  ): Promise<void> {
    const sets: SQL[] = [];
    if (valores.precio !== undefined) sets.push(sql`subprice = ${valores.precio}`);
    if (valores.descuento !== undefined) sets.push(sql`remise_percent = ${valores.descuento}`);
    if (sets.length === 0) return;
    await tx.execute(
      sql`UPDATE ${t('propaldet')} SET ${sql.join(sets, sql`, `)} WHERE rowid = ${idLinea}`,
    );
  }

  /** deleteLine: la línea y sus campos adicionales. */
  async borrarLinea(tx: LegacyTx, idPresupuesto: number, idLinea: number): Promise<boolean> {
    await tx.execute(
      sql`DELETE FROM ${t('propaldet_extrafields')} WHERE fk_object = ${idLinea}
            AND fk_object IN (SELECT rowid FROM ${t('propaldet')} WHERE fk_propal = ${idPresupuesto})`,
    );
    return (
      (await afectadas(
        tx,
        sql`DELETE FROM ${t('propaldet')} WHERE rowid = ${idLinea} AND fk_propal = ${idPresupuesto}`,
      )) > 0
    );
  }

  /** line_order(true): posiciones 1..n en el orden actual. */
  async renumerarLineas(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(sql`SET @rang := 0`);
    await tx.execute(
      sql`UPDATE ${t('propaldet')} SET rang = (@rang := @rang + 1)
          WHERE fk_propal = ${id} ORDER BY rang, rowid`,
    );
  }

  /** update_price(1): suma de las líneas que no son opción (special_code 3). */
  async guardarTotales(tx: LegacyTx, id: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('propal')} p
          JOIN (SELECT COALESCE(SUM(total_ht), 0) AS ht, COALESCE(SUM(total_tva), 0) AS tva,
                       COALESCE(SUM(total_ttc), 0) AS ttc
                FROM ${t('propaldet')} WHERE fk_propal = ${id} AND special_code <> 3) s
          SET p.total_ht = s.ht, p.total_tva = s.tva, p.total_ttc = s.ttc, p.localtax1 = 0,
              p.localtax2 = 0, p.multicurrency_total_ht = s.ht, p.multicurrency_total_tva = s.tva,
              p.multicurrency_total_ttc = s.ttc
          WHERE p.rowid = ${id}`,
    );
  }

  /** mod_propale_marbre: PR<aamm>-<nnnn> (MAX del consecutivo de la empresa). */
  async siguienteRef(
    tx: LegacyTx,
    prefijo: string,
    aamm: string,
    entidad: number,
  ): Promise<string> {
    const desde = prefijo.length + 6;
    const [f] = await filas(
      tx,
      sql`SELECT MAX(CAST(SUBSTRING(ref FROM ${desde}) AS SIGNED)) AS maximo FROM ${t('propal')}
          WHERE ref LIKE ${`${prefijo.replace(/[\\%_]/g, (c) => `\\${c}`)}____-%`} AND entity = ${entidad}`,
    );
    const siguiente = n(f?.maximo) + 1;
    const numero = siguiente > 9999 ? String(siguiente) : String(siguiente).padStart(4, '0');
    return `${prefijo}${aamm}-${numero}`;
  }

  async refExiste(tx: LegacyTx, ref: string, entidad: number): Promise<boolean> {
    const [f] = await filas(
      tx,
      sql`SELECT 1 AS ok FROM ${t('propal')} WHERE ref = ${ref} AND entity = ${entidad}`,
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
        sql`UPDATE ${t('propal')} SET ref = ${ref}, fk_statut = 1, date_valid = ${ahora},
              fk_user_valid = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut = 0`,
      )) > 0
    );
  }

  /** setDraft (desde validado). */
  async aBorrador(tx: LegacyTx, id: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('propal')} SET fk_statut = 0, online_sign_ip = NULL, online_sign_name = NULL
            WHERE rowid = ${id} AND fk_statut = 1`,
      )) > 0
    );
  }

  /** Facturas o pedidos creados desde el presupuesto (no se borra si los tiene). */
  async documentosPosteriores(tx: LegacyTx, id: number): Promise<number> {
    const [f] = await filas(
      tx,
      sql`SELECT COUNT(*) AS total FROM ${t('element_element')}
          WHERE sourcetype = 'propal' AND fk_source = ${id} AND targettype IN ('facture', 'commande')`,
    );
    return n(f?.total);
  }

  /** Propal::delete (sin los archivos: se borran después del commit). */
  async borrar(tx: LegacyTx, id: number): Promise<boolean> {
    await tx.execute(sql`DELETE FROM ${t('categorie_propal')} WHERE fk_propal = ${id}`);
    await tx.execute(
      sql`DELETE FROM ${t('propaldet_extrafields')}
          WHERE fk_object IN (SELECT rowid FROM ${t('propaldet')} WHERE fk_propal = ${id})`,
    );
    await tx.execute(sql`DELETE FROM ${t('propaldet')} WHERE fk_propal = ${id}`);
    await tx.execute(
      sql`DELETE FROM ${t('element_element')}
          WHERE (sourcetype = 'propal' AND fk_source = ${id})
             OR (targettype = 'propal' AND fk_target = ${id})`,
    );
    await tx.execute(
      sql`DELETE ec FROM ${t('element_contact')} ec
          JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact
          WHERE ec.element_id = ${id} AND tc.element = 'propal'`,
    );
    await tx.execute(sql`DELETE FROM ${t('propal_extrafields')} WHERE fk_object = ${id}`);
    return (await afectadas(tx, sql`DELETE FROM ${t('propal')} WHERE rowid = ${id}`)) > 0;
  }

  /** ActionComm::create de un evento automático (AC_OTH_AUTO) con su recurso (el usuario). */
  async registrarEvento(tx: LegacyTx, e: EventoPresupuesto): Promise<number> {
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, entity, datep, datep2, fk_action, code, datec, fk_user_author,
        fk_user_action, fk_soc, fk_contact, fk_parent, transparency, priority, visibility, fulldayevent,
        percent, location, durationp, label, note, event_paid, status, fk_element, elementtype)
      SELECT '(PROV)', ${e.entidad}, ${e.ahora}, ${e.ahora}, ca.id, ${e.codigo}, ${e.ahora}, ${e.idUsuario},
        ${e.idUsuario}, ${e.idTercero}, NULL, 0, 0, 0, 'default', 0, -1, '', 0,
        ${e.etiqueta.slice(0, 255)}, ${e.nota}, 0, 0, ${e.idPresupuesto}, 'propal'
      FROM ${t('c_actioncomm')} ca WHERE ca.code = ${e.tipo ?? 'AC_OTH_AUTO'}`);
    const idEvento = (r as unknown as { insertId: number }).insertId;
    if (!idEvento) return 0;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    const c = e.correo;
    if (c) {
      const vacio = (v: string) => (v === '' ? null : v);
      await tx.execute(
        sql`UPDATE ${t('actioncomm')} SET email_msgid = ${vacio(c.msgid)}, email_from = ${vacio(c.de)},
              email_subject = ${vacio(c.asunto.slice(0, 255))}, email_to = ${vacio(c.para)},
              email_tocc = ${vacio(c.copia)}, email_tobcc = ${vacio(c.copiaOculta)},
              fk_contact = ${c.contactos.length === 1 ? c.contactos[0] : null},
              percent = ${e.tipo === 'AC_EMAIL' ? 100 : -1}
            WHERE id = ${idEvento}`,
      );
    }
    await tx.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, answer_status,
        mandatory, transparency)
      VALUES (${idEvento}, 'user', ${e.idUsuario}, 0, 0, 0)`);
    for (const contacto of [...new Set(c?.contactos ?? [])]) {
      await tx.execute(sql`
        INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, answer_status,
          mandatory, transparency)
        VALUES (${idEvento}, 'socpeople', ${contacto}, 0, 0, 0)`);
    }
    return idEvento;
  }

  /** integrosAuditoriaAgregar('cotizaciones', 'propal', …). */
  async registrarAuditoria(
    tx: LegacyTx,
    a: {
      idPresupuesto: number;
      pagina: string;
      idEvento: number;
      idUsuario: number;
      ahora: string;
      cambios: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('cotizaciones', ${a.pagina}, 'propal', ${a.idPresupuesto}, ${a.idEvento || null},
        ${a.idUsuario}, ${a.ahora}, ${a.cambios})`);
  }

  // ── Cerrar, facturado y reabrir ───────────────────────────────────────────────────────────

  /**
   * Propal::closeProposal (desde validado): la nota se suma a la privada (dol_concatdesc, la da
   * quien llama) y la pública se reescribe igual; firmado guarda fecha y usuario de la firma.
   */
  async cerrar(
    tx: LegacyTx,
    id: number,
    c: { estado: 2 | 3; notaPrivada: string; idUsuario: number; ahora: string },
  ): Promise<boolean> {
    const firma =
      c.estado === 2
        ? sql`, date_signature = ${c.ahora}, fk_user_signature = ${c.idUsuario}`
        : sql``;
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('propal')} SET fk_statut = ${c.estado}, note_private = ${c.notaPrivada},
              note_public = COALESCE(note_public, '')${firma}
            WHERE rowid = ${id} AND fk_statut = 1`,
      )) > 0
    );
  }

  /** Propal::classifyBilled (solo desde firmado). */
  async clasificarFacturado(
    tx: LegacyTx,
    id: number,
    idUsuario: number,
    ahora: string,
  ): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('propal')} SET fk_statut = 4, note_private = COALESCE(note_private, ''),
              date_cloture = ${ahora}, fk_user_cloture = ${idUsuario}
            WHERE rowid = ${id} AND fk_statut = 2`,
      )) > 0
    );
  }

  /** Propal::reopen a validado (desde firmado, no firmado, facturado o cancelado). */
  async reabrir(tx: LegacyTx, id: number): Promise<boolean> {
    return (
      (await afectadas(
        tx,
        sql`UPDATE ${t('propal')} SET fk_statut = 1, date_cloture = NULL, fk_user_cloture = NULL
            WHERE rowid = ${id} AND fk_statut IN (2, 3, 4, -1)`,
      )) > 0
    );
  }

  /** Nota privada actual (para sumarle la del cierre). */
  async notaPrivada(tx: LegacyTx, id: number): Promise<string | null> {
    const [f] = await filas(tx, sql`SELECT note_private FROM ${t('propal')} WHERE rowid = ${id}`);
    return f ? texto(f.note_private) : null;
  }

  /**
   * Societe::setAsCustomer al firmar: cliente (1), o cliente y prospecto (3) si era prospecto. Se
   * escribe aquí y no con el dominio terceros porque terceros depende de facturación.
   */
  async marcarCliente(tx: LegacyTx, idTercero: number, conservarProspecto: boolean) {
    await tx.execute(
      sql`UPDATE ${t('societe')}
          SET client = ${conservarProspecto ? sql`CASE WHEN client IN (2, 3) THEN 3 ELSE 1 END` : sql`1`}
          WHERE rowid = ${idTercero}`,
    );
  }

  /** Lo que createFromProposal copia del presupuesto al pedido. */
  async origenPedido(tx: LegacyTx, id: number, entidad: number): Promise<PresupuestoOrigen | null> {
    const [p] = await filas(
      tx,
      sql`SELECT rowid, ref, fk_soc, fk_projet, ref_client, note_private, note_public,
                 fk_cond_reglement, deposit_percent, fk_mode_reglement, fk_account, fk_availability,
                 fk_input_reason, ${FECHA_HORA('date_livraison')} AS date_livraison, fk_delivery_address,
                 fk_shipping_method, fk_warehouse,
                 fk_incoterms, location_incoterms
          FROM ${t('propal')} WHERE rowid = ${id}`,
    );
    if (!p) return null;
    const lineas = await filas(
      tx,
      sql`SELECT rowid, fk_product, label, description, vat_src_code, tva_tx, localtax1_tx, localtax2_tx, qty,
                 remise_percent, fk_remise_except, CAST(subprice AS DECIMAL(24,8)) AS subprice,
                 product_type, ${FECHA_HORA('date_start')} AS date_start,
                 ${FECHA_HORA('date_end')} AS date_end, info_bits,
                 CAST(buy_price_ht AS DECIMAL(24,8)) AS buy_price_ht, fk_product_fournisseur_price,
                 special_code, rang, fk_unit
          FROM ${t('propaldet')} WHERE fk_propal = ${id} ORDER BY rang, rowid`,
    );
    // fetch_optionals: todos los campos adicionales definidos del presupuesto (null sin valor).
    const definidos = (
      await filas(
        tx,
        sql`SELECT name, entity FROM ${t('extrafields')} WHERE elementtype = 'propal'`,
      )
    )
      .filter((f) => ['0', String(entidad)].includes(String(texto(f.entity) ?? '')))
      .map((f) => texto(f.name) ?? '')
      .filter((nombre) => /^[a-z_0-9]+$/.test(nombre));
    const [fila] = await filas(
      tx,
      sql`SELECT * FROM ${t('propal_extrafields')} WHERE fk_object = ${id}`,
    );
    const extras: Record<string, string | null> = {};
    for (const nombre of definidos) extras[nombre] = fila ? texto(fila[nombre]) : null;
    const id0 = (v: unknown) => (n(v) > 0 ? n(v) : null);
    return {
      id: n(p.rowid),
      ref: texto(p.ref) ?? '',
      idTercero: n(p.fk_soc),
      idProyecto: id0(p.fk_projet),
      refCliente: texto(p.ref_client),
      notaPrivada: texto(p.note_private),
      notaPublica: texto(p.note_public),
      condicionPago: id0(p.fk_cond_reglement),
      anticipo: texto(p.deposit_percent),
      modoPago: id0(p.fk_mode_reglement),
      cuenta: id0(p.fk_account),
      disponibilidad: id0(p.fk_availability),
      origen: id0(p.fk_input_reason),
      entrega: texto(p.date_livraison),
      direccionEntrega: id0(p.fk_delivery_address),
      metodoEnvio: id0(p.fk_shipping_method),
      almacen: id0(p.fk_warehouse),
      incoterms: n(p.fk_incoterms),
      lugarIncoterms: texto(p.location_incoterms),
      extras,
      lineas: lineas.map((l) => ({
        id: n(l.rowid),
        idProducto: id0(l.fk_product),
        etiqueta: texto(l.label),
        descripcion: texto(l.description),
        codigoIva: texto(l.vat_src_code),
        iva: texto(l.tva_tx) ?? '0',
        localtax1: texto(l.localtax1_tx) ?? '0',
        localtax2: texto(l.localtax2_tx) ?? '0',
        cantidad: texto(l.qty) ?? '0',
        descuento: texto(l.remise_percent) ?? '0',
        idDescuentoCliente: id0(l.fk_remise_except),
        precio: texto(l.subprice) ?? '0',
        tipo: n(l.product_type),
        inicio: texto(l.date_start),
        fin: texto(l.date_end),
        infoBits: n(l.info_bits),
        precioCompra: texto(l.buy_price_ht),
        idPrecioProveedor: id0(l.fk_product_fournisseur_price),
        codigoEspecial: n(l.special_code),
        rang: n(l.rang),
        unidad: id0(l.fk_unit),
      })),
    };
  }

  // ── Foto para la auditoría ────────────────────────────────────────────────────────────────

  /** ExtraFields::fetch_name_optionals_label de propal y propaldet (orden por pos). */
  async definicionesExtras(
    tx: LegacyTx,
    entidad: number,
  ): Promise<{
    cabecera: DefinicionExtra[];
    linea: DefinicionExtra[];
    listas: Map<string, string>;
  }> {
    const r = (
      await filas(
        tx,
        sql`SELECT name, label, type, elementtype, param, list, fieldcomputed, entity
            FROM ${t('extrafields')} WHERE elementtype IN ('propal', 'propaldet') ORDER BY pos`,
      )
    ).filter((f) => ['0', String(entidad)].includes(String(texto(f.entity) ?? '')));
    const def = (f: Fila): DefinicionExtra => ({
      nombre: texto(f.name) ?? '',
      etiqueta: texto(f.label) ?? '',
      tipo: texto(f.type) ?? '',
      visible: !['', '0'].includes((texto(f.list) ?? '').trim()),
      calculado: !!texto(f.fieldcomputed),
      opciones: opcionesSelectExtra(texto(f.param)),
    });
    const listas = new Map<string, string>();
    for (const f of r) {
      if (texto(f.type) !== 'sellist') continue;
      const m = /s:\d+:"([a-z_0-9]+:[^"]*)"/.exec(texto(f.param) ?? '');
      if (m) listas.set(`${texto(f.elementtype)}.${texto(f.name)}`, m[1]);
    }
    return {
      cabecera: r.filter((f) => texto(f.elementtype) === 'propal').map(def),
      linea: r.filter((f) => texto(f.elementtype) === 'propaldet').map(def),
      listas,
    };
  }

  private async filaExtra(
    tx: LegacyTx,
    tabla: 'propal_extrafields' | 'propaldet_extrafields',
    id: number,
    listas: Map<string, string>,
  ): Promise<FilaExtra | null> {
    const [f] = await filas(tx, sql`SELECT * FROM ${t(tabla)} WHERE fk_object = ${id}`);
    if (!f) return null;
    const valores: Record<string, string | null> = {};
    for (const [k, v] of Object.entries(f)) valores[k] = texto(v) ?? (v === '' ? '' : null);
    const etiquetas: Record<string, string> = {};
    const elemento = tabla === 'propal_extrafields' ? 'propal' : 'propaldet';
    for (const [clave, lista] of listas) {
      const [el, campo = ''] = clave.split('.');
      if (el !== elemento || !(n(valores[campo]) > 0)) continue;
      const [tablaLista = '', etiqueta = '', llave = 'rowid'] = lista.split(':');
      const simple = /^[a-z_0-9]+$/;
      const columnas = etiqueta.split('|').map((c) => c.replace(/^.*\./, ''));
      if (
        !simple.test(tablaLista) ||
        !simple.test(llave || 'rowid') ||
        !columnas.every((c) => simple.test(c))
      )
        continue;
      const [o] = await filas(
        tx,
        sql`SELECT ${sql.raw(columnas.join(', '))} FROM ${t(tablaLista)}
            WHERE ${sql.raw(llave || 'rowid')} = ${valores[campo]} LIMIT 1`,
      );
      if (o)
        etiquetas[campo] = columnas
          .map((c) => texto(o[c]) ?? '')
          .filter((x) => x)
          .join(' ');
    }
    return { valores, etiquetas };
  }

  /** Todo lo que integrosVentasTabsFoto('cotizacion') mira (null si no existe). */
  async datosFoto(
    tx: LegacyTx,
    id: number,
    listas: Map<string, string>,
  ): Promise<DatosFotoPresupuesto | null> {
    const [f] = await filas(
      tx,
      sql`SELECT p.ref, p.ref_client, p.fk_statut, s.nom AS cliente,
                 ${FECHA('p.datep')} AS datep, ${FECHA_HORA('p.fin_validite')} AS fin_validite,
                 ${FECHA_HORA('p.date_cloture')} AS date_cloture, ${FECHA('p.date_livraison')} AS date_livraison,
                 p.fk_cond_reglement, cr.libelle AS condicion, p.fk_mode_reglement, cp.libelle AS modo,
                 p.fk_account, ba.label AS cuenta, p.deposit_percent, p.fk_availability, av.label AS disponibilidad,
                 p.fk_shipping_method, sm.libelle AS envio, p.fk_warehouse, en.ref AS almacen,
                 p.fk_input_reason, ir.label AS origen, p.fk_projet, CONCAT(pj.ref, ' - ', pj.title) AS proyecto,
                 p.fk_incoterms, inc.code AS incoterm, p.location_incoterms, p.multicurrency_code,
                 p.multicurrency_tx, p.remise_percent, p.model_pdf, p.note_public, p.note_private,
                 CAST(p.total_ht AS DECIMAL(24,8)) AS total_ht, CAST(p.total_tva AS DECIMAL(24,8)) AS total_tva,
                 CAST(p.total_ttc AS DECIMAL(24,8)) AS total_ttc,
                 CAST(p.multicurrency_total_ttc AS DECIMAL(24,8)) AS multicurrency_total_ttc
          FROM ${t('propal')} p
          LEFT JOIN ${t('societe')} s ON s.rowid = p.fk_soc
          LEFT JOIN ${t('c_payment_term')} cr ON cr.rowid = p.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = p.fk_mode_reglement
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = p.fk_account
          LEFT JOIN ${t('c_availability')} av ON av.rowid = p.fk_availability
          LEFT JOIN ${t('c_shipment_mode')} sm ON sm.rowid = p.fk_shipping_method
          LEFT JOIN ${t('entrepot')} en ON en.rowid = p.fk_warehouse
          LEFT JOIN ${t('c_input_reason')} ir ON ir.rowid = p.fk_input_reason
          LEFT JOIN ${t('projet')} pj ON pj.rowid = p.fk_projet
          LEFT JOIN ${t('c_incoterms')} inc ON inc.rowid = p.fk_incoterms
          WHERE p.rowid = ${id}`,
    );
    if (!f) return null;
    const lineas = await filas(
      tx,
      sql`SELECT d.rowid, d.rang, p.ref AS prod_ref, p.label AS prod_label, d.description, d.qty,
                 CAST(d.subprice AS DECIMAL(24,8)) AS subprice,
                 CAST(d.multicurrency_subprice AS DECIMAL(24,8)) AS multicurrency_subprice,
                 d.remise_percent, d.tva_tx, CAST(d.total_ht AS DECIMAL(24,8)) AS total_ht,
                 CAST(d.total_ttc AS DECIMAL(24,8)) AS total_ttc
          FROM ${t('propaldet')} d LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_propal = ${id} ORDER BY d.rang, d.rowid`,
    );
    const contactos = await filas(
      tx,
      sql`SELECT ec.rowid, tc.code, tc.libelle, tc.source,
                 CASE WHEN tc.source = 'internal'
                   THEN (SELECT TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''), ' (', u.login, ')'))
                         FROM ${t('user')} u WHERE u.rowid = ec.fk_socpeople)
                   ELSE (SELECT TRIM(CONCAT(COALESCE(sp.firstname, ''), ' ', COALESCE(sp.lastname, '')))
                         FROM ${t('socpeople')} sp WHERE sp.rowid = ec.fk_socpeople)
                 END AS persona
          FROM ${t('element_contact')} ec
          JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact
          WHERE ec.element_id = ${id} AND tc.element = 'propal'`,
    );
    const vinculos = await filas(
      tx,
      sql`SELECT rowid, fk_source, sourcetype, fk_target, targettype FROM ${t('element_element')}
          WHERE (fk_source = ${id} AND sourcetype = 'propal') OR (fk_target = ${id} AND targettype = 'propal')`,
    );
    const textosVinculo: Array<{ id: number; texto: string }> = [];
    for (const v of vinculos) {
      const esOrigen = n(v.fk_source) === id && texto(v.sourcetype) === 'propal';
      const tipo = (esOrigen ? texto(v.targettype) : texto(v.sourcetype)) ?? '';
      const idOtro = esOrigen ? n(v.fk_target) : n(v.fk_source);
      textosVinculo.push({ id: n(v.rowid), texto: await this.nombreVinculo(tx, tipo, idOtro) });
    }
    const correos = await filas(
      tx,
      sql`SELECT id, ${FECHA_HORA('datep')} AS fecha, email_to, email_tocc, email_subject
          FROM ${t('actioncomm')}
          WHERE fk_element = ${id} AND elementtype = 'propal' AND code = 'AC_PROPAL_SENTBYMAIL'`,
    );
    const enlaces = await filas(
      tx,
      sql`SELECT rowid, url, label FROM ${t('links')} WHERE objecttype = 'propal' AND objectid = ${id}`,
    );
    const extrasLineas = new Map<number, FilaExtra | null>();
    for (const l of lineas) {
      extrasLineas.set(
        n(l.rowid),
        await this.filaExtra(tx, 'propaldet_extrafields', n(l.rowid), listas),
      );
    }
    const dic = (idCol: unknown, nombre: unknown) => (n(idCol) > 0 ? (texto(nombre) ?? '') : '');
    return {
      ref: texto(f.ref) ?? '',
      refCliente: texto(f.ref_client),
      cliente: texto(f.cliente) ?? '',
      estado: n(f.fk_statut),
      fecha: texto(f.datep),
      finValidez: texto(f.fin_validite),
      fechaCierre: texto(f.date_cloture),
      entrega: texto(f.date_livraison),
      condicionPago: dic(f.fk_cond_reglement, f.condicion),
      modoPago: dic(f.fk_mode_reglement, f.modo),
      cuenta: dic(f.fk_account, f.cuenta),
      anticipo: texto(f.deposit_percent),
      disponibilidad: dic(f.fk_availability, f.disponibilidad),
      metodoEnvio: dic(f.fk_shipping_method, f.envio),
      almacen: dic(f.fk_warehouse, f.almacen),
      origen: dic(f.fk_input_reason, f.origen),
      proyecto: dic(f.fk_projet, f.proyecto),
      incoterms: `${dic(f.fk_incoterms, f.incoterm)} ${texto(f.location_incoterms) ?? ''}`.trim(),
      moneda: texto(f.multicurrency_code),
      tasaMoneda: texto(f.multicurrency_tx),
      descuentoGlobal: texto(f.remise_percent),
      modeloPdf: texto(f.model_pdf),
      notaPublica: texto(f.note_public),
      notaPrivada: texto(f.note_private),
      totalSinIva: texto(f.total_ht),
      totalIva: texto(f.total_tva),
      totalConIva: texto(f.total_ttc),
      totalDivisa: texto(f.multicurrency_total_ttc),
      extras: await this.filaExtra(tx, 'propal_extrafields', id, listas),
      lineas: lineas.map((l) => ({
        id: n(l.rowid),
        rang: n(l.rang),
        refProducto: texto(l.prod_ref),
        nombreProducto: texto(l.prod_label),
        descripcion: texto(l.description),
        cantidad: texto(l.qty),
        precio: texto(l.subprice),
        precioDivisa: texto(l.multicurrency_subprice),
        descuento: texto(l.remise_percent),
        iva: texto(l.tva_tx),
        totalSinIva: texto(l.total_ht),
        totalConIva: texto(l.total_ttc),
        extras: extrasLineas.get(n(l.rowid)) ?? null,
      })),
      contactos: contactos.map((c) => ({
        id: n(c.rowid),
        codigo: texto(c.code) ?? '',
        rol: texto(c.libelle) ?? '',
        persona: texto(c.persona) ?? '',
      })),
      vinculos: textosVinculo,
      correos: correos.map((c) => ({
        id: n(c.id),
        fecha: texto(c.fecha),
        para: texto(c.email_to),
        copia: texto(c.email_tocc),
        asunto: texto(c.email_subject),
      })),
      enlaces: enlaces.map((e) => ({
        id: n(e.rowid),
        url: texto(e.url) ?? '',
        etiqueta: texto(e.label) ?? '',
      })),
    };
  }

  /** integrosVentasTabsNombreVinculo: "Factura FA2612-0001" (o "tipo #id"). */
  private async nombreVinculo(tx: LegacyTx, tipo: string, id: number): Promise<string> {
    const def = NOMBRE_VINCULO[tipo];
    if (!def) return `${tipo} #${id}`;
    const [o] = await filas(tx, sql`SELECT ref FROM ${t(def[0])} WHERE rowid = ${id}`);
    return `${def[1]} ${o ? (texto(o.ref) ?? '') : `#${id}`}`;
  }
}
