import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);
const fecha = (v: unknown): string | null => {
  const s = nulo(v);
  return s && !s.startsWith('0000') ? s : null;
};

/** Código y etiqueta de un diccionario (condición, modo, disponibilidad, origen, envío). */
export interface CodigoEtiqueta {
  id: number;
  codigo: string | null;
  etiqueta: string | null;
}

/** Lo que el PDF y el correo leen del presupuesto (Propal::fetch + fetch_lines + fetch_thirdparty). */
export interface PresupuestoDocumento {
  id: number;
  ref: string;
  refCliente: string | null;
  estado: number;
  fecha: string | null;
  finValidez: string | null;
  entrega: string | null;
  fechaCreacion: string | null;
  totalSinIva: string;
  totalIva: string;
  total: string;
  moneda: string | null;
  notaPublica: string | null;
  idAutor: number;
  condicion: CodigoEtiqueta & { documento: string | null };
  modo: CodigoEtiqueta;
  disponibilidad: CodigoEtiqueta;
  origen: CodigoEtiqueta;
  envio: CodigoEtiqueta;
  /** 'REF - título' del proyecto, o ''. */
  proyecto: string;
  cuenta: { label: string | null; banco: string | null; numero: string | null } | null;
  cliente: {
    id: number;
    nombre: string;
    alias: string | null;
    nit: string | null;
    correo: string | null;
  };
  lineas: Array<{
    tipo: number;
    especial: number;
    /** propaldet.label (etiqueta propia de la línea). */
    etiqueta: string | null;
    producto: string | null;
    ref: string | null;
    descripcion: string | null;
    cantidad: string;
    precio: string;
    descuento: string;
    iva: string;
    subtotal: string;
    total: string;
  }>;
}

export interface UsuarioCorreo {
  id: number;
  nombre: string;
  apellido: string;
  correo: string;
  celular: string;
  telefono: string;
  firma: string;
}

export interface ContactoCorreo {
  id: number;
  nombre: string;
  apellido: string;
  correo: string;
}

export interface PlantillaCorreo {
  id: number;
  etiqueta: string;
  asunto: string;
  contenido: string;
  /** joinfiles: adjuntar el PDF. */
  adjuntar: boolean;
  predeterminada: boolean;
}

/**
 * Lectura del presupuesto para su PDF y su correo: cabecera con los diccionarios que traduce el
 * formato, líneas, cliente, comercial, contactos con correo y plantillas de correo (propal_send).
 */
@Injectable()
export class PresupuestosDocumentoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async presupuesto(id: number, entidad: number): Promise<PresupuestoDocumento | null> {
    const [f] = await this.filas(
      sql`SELECT p.rowid, p.ref, p.ref_client, p.fk_statut, DATE_FORMAT(p.datep, '%Y-%m-%d') AS datep,
                 DATE_FORMAT(p.fin_validite, '%Y-%m-%d') AS fin_validite,
                 DATE_FORMAT(p.date_livraison, '%Y-%m-%d') AS date_livraison,
                 DATE_FORMAT(p.datec, '%Y-%m-%d %H:%i:%s') AS datec,
                 p.total_ht, p.total_tva, p.total_ttc, p.multicurrency_code, p.note_public, p.fk_user_author,
                 p.fk_cond_reglement, cr.code AS cr_code, cr.libelle AS cr_libelle, cr.libelle_facture AS cr_doc,
                 p.fk_mode_reglement, cp.code AS cp_code, cp.libelle AS cp_libelle,
                 p.fk_availability, ca.code AS ca_code, ca.label AS ca_label,
                 p.fk_input_reason, ir.code AS ir_code, ir.label AS ir_label,
                 p.fk_shipping_method, sm.code AS sm_code, sm.libelle AS sm_libelle,
                 pj.ref AS proyecto_ref, pj.title AS proyecto_titulo,
                 p.fk_account, ba.label AS ba_label, ba.bank AS ba_bank, ba.number AS ba_number,
                 s.rowid AS soc, s.nom, s.name_alias, s.siren, s.email
          FROM ${t('propal')} p
          JOIN ${t('societe')} s ON s.rowid = p.fk_soc
          LEFT JOIN ${t('c_payment_term')} cr ON cr.rowid = p.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = p.fk_mode_reglement
          LEFT JOIN ${t('c_availability')} ca ON ca.rowid = p.fk_availability
          LEFT JOIN ${t('c_input_reason')} ir ON ir.rowid = p.fk_input_reason
          LEFT JOIN ${t('c_shipment_mode')} sm ON sm.rowid = p.fk_shipping_method
          LEFT JOIN ${t('projet')} pj ON pj.rowid = p.fk_projet
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = p.fk_account
          WHERE p.rowid = ${id} AND p.entity IN (0, ${entidad})`,
    );
    if (!f) return null;
    const lineas = await this.filas(
      sql`SELECT d.product_type, d.special_code, d.label, pr.label AS producto, pr.ref, d.description,
                 d.qty, d.subprice, d.remise_percent, d.tva_tx, d.total_ht, d.total_ttc
          FROM ${t('propaldet')} d LEFT JOIN ${t('product')} pr ON pr.rowid = d.fk_product
          WHERE d.fk_propal = ${id} ORDER BY d.rang, d.rowid`,
    );
    const dic = (idc: unknown, codigo: unknown, etiqueta: unknown): CodigoEtiqueta => ({
      id: n(idc),
      codigo: nulo(codigo),
      etiqueta: nulo(etiqueta),
    });
    return {
      id: n(f.rowid),
      ref: texto(f.ref),
      refCliente: nulo(f.ref_client),
      estado: n(f.fk_statut),
      fecha: fecha(f.datep),
      finValidez: fecha(f.fin_validite),
      entrega: fecha(f.date_livraison),
      fechaCreacion: fecha(f.datec),
      totalSinIva: texto(f.total_ht) || '0',
      totalIva: texto(f.total_tva) || '0',
      total: texto(f.total_ttc) || '0',
      moneda: nulo(f.multicurrency_code),
      notaPublica: nulo(f.note_public),
      idAutor: n(f.fk_user_author),
      condicion: {
        ...dic(f.fk_cond_reglement, f.cr_code, f.cr_libelle),
        documento: nulo(f.cr_doc),
      },
      modo: dic(f.fk_mode_reglement, f.cp_code, f.cp_libelle),
      disponibilidad: dic(f.fk_availability, f.ca_code, f.ca_label),
      origen: dic(f.fk_input_reason, f.ir_code, f.ir_label),
      envio: dic(f.fk_shipping_method, f.sm_code, f.sm_libelle),
      proyecto:
        f.proyecto_ref !== null && f.proyecto_ref !== undefined
          ? `${texto(f.proyecto_ref)} - ${texto(f.proyecto_titulo)}`.replace(/^[\s-]+|[\s-]+$/g, '')
          : '',
      cuenta:
        n(f.fk_account) > 0 && f.ba_label !== undefined && f.ba_label !== null
          ? { label: nulo(f.ba_label), banco: nulo(f.ba_bank), numero: nulo(f.ba_number) }
          : null,
      cliente: {
        id: n(f.soc),
        nombre: texto(f.nom),
        alias: nulo(f.name_alias),
        nit: nulo(f.siren),
        correo: nulo(f.email),
      },
      lineas: lineas.map((l) => ({
        tipo: n(l.product_type),
        especial: n(l.special_code),
        etiqueta: nulo(l.label),
        producto: nulo(l.producto),
        ref: nulo(l.ref),
        descripcion: nulo(l.description),
        cantidad: texto(l.qty) || '0',
        precio: texto(l.subprice) || '0',
        descuento: texto(l.remise_percent) || '0',
        iva: texto(l.tva_tx) || '0',
        subtotal: texto(l.total_ht) || '0',
        total: texto(l.total_ttc) || '0',
      })),
    };
  }

  /** getIdContact('internal', 'SALESREPFOLL'): el primer representante comercial del presupuesto. */
  async comercial(id: number): Promise<number | null> {
    const [f] = await this.filas(
      sql`SELECT ec.fk_socpeople FROM ${t('element_contact')} ec
          JOIN ${t('user')} u ON u.rowid = ec.fk_socpeople
          JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact
          WHERE ec.element_id = ${id} AND tc.element = 'propal' AND tc.source = 'internal'
            AND tc.code = 'SALESREPFOLL' AND tc.active = 1
          LIMIT 1`,
    );
    return f ? n(f.fk_socpeople) : null;
  }

  async usuario(id: number): Promise<UsuarioCorreo | null> {
    const [f] = await this.filas(
      sql`SELECT rowid, firstname, lastname, email, user_mobile, office_phone, signature
          FROM ${t('user')} WHERE rowid = ${id}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      nombre: texto(f.firstname),
      apellido: texto(f.lastname),
      correo: texto(f.email),
      celular: texto(f.user_mobile),
      telefono: texto(f.office_phone),
      firma: texto(f.signature),
    };
  }

  /** Contactos activos del cliente con correo (la lista de destinatarios del formulario). */
  async contactosCliente(idCliente: number): Promise<ContactoCorreo[]> {
    const filas = await this.filas(
      sql`SELECT rowid, firstname, lastname, email FROM ${t('socpeople')}
          WHERE fk_soc = ${idCliente} AND statut = 1 AND email IS NOT NULL AND email <> ''
          ORDER BY lastname, firstname`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.firstname),
      apellido: texto(f.lastname),
      correo: texto(f.email),
    }));
  }

  /** liste_contact(-1, 'external'): ids de los contactos externos del presupuesto. */
  async contactosPresupuesto(id: number): Promise<number[]> {
    const filas = await this.filas(
      sql`SELECT ec.fk_socpeople FROM ${t('element_contact')} ec
          JOIN ${t('c_type_contact')} tc ON tc.rowid = ec.fk_c_type_contact
          WHERE ec.element_id = ${id} AND tc.element = 'propal' AND tc.source = 'external'
          ORDER BY ec.rowid`,
    );
    return filas.map((f) => n(f.fk_socpeople));
  }

  /**
   * FormMail::getEMailTemplate de propal: activas, públicas o del usuario, en español o sin
   * idioma, ordenadas por posición, idioma (las con idioma primero) y etiqueta.
   */
  async plantillas(idUsuario: number, entidad: number): Promise<PlantillaCorreo[]> {
    const filas = await this.filas(
      sql`SELECT rowid, label, topic, content, joinfiles, defaultfortype
          FROM ${t('c_email_templates')}
          WHERE type_template IN ('propal', 'propal_send', 'all') AND entity IN (0, ${entidad})
            AND (private = 0 OR fk_user = ${idUsuario}) AND active = 1
            AND (lang IN ('es_CO', 'es_ES') OR lang IS NULL OR lang = '')
          ORDER BY position ASC, lang DESC, label ASC`,
    );
    return filas.map((f) => ({
      id: n(f.rowid),
      etiqueta: texto(f.label),
      asunto: texto(f.topic),
      contenido: texto(f.content),
      adjuntar: texto(f.joinfiles) === '1',
      predeterminada: n(f.defaultfortype) === 1,
    }));
  }
}
