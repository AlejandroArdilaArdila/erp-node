import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);
const n = (v: unknown) => Number(v ?? 0);

/** Código y etiqueta de un diccionario (condición, medio, disponibilidad…). */
export interface CodigoEtiquetaPedido {
  id: number;
  codigo: string | null;
  etiqueta: string | null;
}

/** Lo que el PDF necesita del pedido, como lo carga Commande::fetch. */
export interface PedidoParaPdf {
  ref: string;
  /** fk_statut (0 borrador, 1 validado, 2 en proceso, 3 entregado, -1 cancelado). */
  estado?: number;
  refCliente: string | null;
  fecha: string | null;
  creacion: string | null;
  entrega: string | null;
  totalSinIva: string;
  total: string;
  moneda: string | null;
  notaPublica: string | null;
  condicion: CodigoEtiquetaPedido & { documento: string | null };
  modo: CodigoEtiquetaPedido;
  disponibilidad: CodigoEtiquetaPedido;
  origen: CodigoEtiquetaPedido;
  envio: CodigoEtiquetaPedido;
  proyecto: string;
  cuenta: { banco: string | null; label: string | null; numero: string | null } | null;
  cliente: {
    nombre: string;
    nit: string | null;
    telefono: string | null;
    direccion: string | null;
    ciudad: string | null;
    paisCodigo: string | null;
    pais: string | null;
    /** Correo del cliente (destinatario propuesto al enviar el pedido). */
    correo?: string;
  };
  lineas: Array<{
    ref: string | null;
    nombre: string | null;
    descripcion: string | null;
    especial: number;
    cantidad: string;
    precio: string;
    descuento: string;
    iva: string;
    subtotal: string;
    totalIva: string;
    inc: string;
  }>;
}

const dic = (f: Fila, p: string): CodigoEtiquetaPedido => ({
  id: n(f[`${p}_id`]),
  codigo: nulo(f[`${p}_codigo`]),
  etiqueta: nulo(f[`${p}_etiqueta`]),
});

/** Lectura del pedido para su PDF (orden_venta_simple). */
@Injectable()
export class PedidoPdfRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  async pedido(id: number, entity: number): Promise<PedidoParaPdf | null> {
    const [f] = await this.filas(
      sql`SELECT c.ref, c.fk_statut, c.ref_client, c.total_ht, c.total_ttc, c.multicurrency_code, c.note_public,
                 DATE_FORMAT(c.date_commande, '%Y-%m-%d') AS fecha,
                 DATE_FORMAT(c.date_creation, '%Y-%m-%d %H:%i:%s') AS creacion,
                 DATE_FORMAT(c.date_livraison, '%Y-%m-%d') AS entrega,
                 c.fk_cond_reglement AS cond_id, cr.code AS cond_codigo, cr.libelle AS cond_etiqueta,
                 cr.libelle_facture AS cond_documento,
                 c.fk_mode_reglement AS modo_id, cp.code AS modo_codigo, cp.libelle AS modo_etiqueta,
                 c.fk_availability AS disp_id, ca.code AS disp_codigo, ca.label AS disp_etiqueta,
                 c.fk_input_reason AS orig_id, ci.code AS orig_codigo, ci.label AS orig_etiqueta,
                 c.fk_shipping_method AS env_id, cs.code AS env_codigo, cs.libelle AS env_etiqueta,
                 pj.ref AS proyecto_ref, pj.title AS proyecto_titulo,
                 ba.rowid AS cuenta_id, ba.bank AS cuenta_banco, ba.label AS cuenta_label,
                 ba.number AS cuenta_numero,
                 s.nom, s.siren, s.phone, s.address, s.email,
                 CASE WHEN s.town REGEXP '^[0-9]+$' AND s.town > 0 THEN COALESCE(cf.ciudad, s.town)
                      ELSE s.town END AS ciudad,
                 co.code AS pais_codigo, co.label AS pais
          FROM ${t('commande')} c
          JOIN ${t('societe')} s ON s.rowid = c.fk_soc
          LEFT JOIN ${t('c_ciudades_fe')} cf ON s.town REGEXP '^[0-9]+$' AND cf.rowid = s.town
          LEFT JOIN ${t('c_country')} co ON co.rowid = s.fk_pays
          LEFT JOIN ${t('c_payment_term')} cr ON cr.rowid = c.fk_cond_reglement
          LEFT JOIN ${t('c_paiement')} cp ON cp.id = c.fk_mode_reglement
          LEFT JOIN ${t('c_availability')} ca ON ca.rowid = c.fk_availability
          LEFT JOIN ${t('c_input_reason')} ci ON ci.rowid = c.fk_input_reason
          LEFT JOIN ${t('c_shipment_mode')} cs ON cs.rowid = c.fk_shipping_method
          LEFT JOIN ${t('projet')} pj ON pj.rowid = c.fk_projet
          LEFT JOIN ${t('bank_account')} ba ON ba.rowid = c.fk_account
          WHERE c.rowid = ${id} AND c.entity = ${entity}`,
    );
    if (!f) return null;
    const lineas = await this.filas(
      sql`SELECT pr.ref, COALESCE(NULLIF(d.label, ''), pr.label) AS nombre, d.description,
                 d.special_code, d.qty, d.subprice, d.remise_percent, d.tva_tx,
                 d.total_ht, d.total_tva, d.total_localtax1
          FROM ${t('commandedet')} d LEFT JOIN ${t('product')} pr ON pr.rowid = d.fk_product
          WHERE d.fk_commande = ${id} ORDER BY d.rang, d.rowid`,
    );
    return {
      ref: texto(f.ref),
      estado: Number(f.fk_statut ?? 0),
      refCliente: nulo(f.ref_client),
      fecha: nulo(f.fecha),
      creacion: nulo(f.creacion),
      entrega: nulo(f.entrega),
      totalSinIva: texto(f.total_ht) || '0',
      total: texto(f.total_ttc) || '0',
      moneda: nulo(f.multicurrency_code),
      notaPublica: nulo(f.note_public),
      condicion: { ...dic(f, 'cond'), documento: nulo(f.cond_documento) },
      modo: dic(f, 'modo'),
      disponibilidad: dic(f, 'disp'),
      origen: dic(f, 'orig'),
      envio: dic(f, 'env'),
      proyecto: `${texto(f.proyecto_ref)} - ${texto(f.proyecto_titulo)}`.replace(
        /^[\s-]+|[\s-]+$/g,
        '',
      ),
      cuenta: n(f.cuenta_id)
        ? {
            banco: nulo(f.cuenta_banco),
            label: nulo(f.cuenta_label),
            numero: nulo(f.cuenta_numero),
          }
        : null,
      cliente: {
        nombre: texto(f.nom),
        nit: nulo(f.siren),
        telefono: nulo(f.phone),
        direccion: nulo(f.address),
        ciudad: nulo(f.ciudad),
        paisCodigo: nulo(f.pais_codigo),
        pais: nulo(f.pais),
        correo: texto(f.email),
      },
      lineas: lineas.map((l) => ({
        ref: nulo(l.ref),
        nombre: nulo(l.nombre),
        descripcion: nulo(l.description),
        especial: n(l.special_code),
        cantidad: texto(l.qty) || '0',
        precio: texto(l.subprice) || '0',
        descuento: texto(l.remise_percent) || '0',
        iva: texto(l.tva_tx) || '0',
        subtotal: texto(l.total_ht) || '0',
        totalIva: texto(l.total_tva) || '0',
        inc: texto(l.total_localtax1) || '0',
      })),
    };
  }
}
