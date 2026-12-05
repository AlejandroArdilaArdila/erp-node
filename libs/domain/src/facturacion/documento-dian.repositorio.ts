import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;
const marcadores = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Tablas de transacción / resolución / configuración DIAN según facture_extrafields.tipo_fac. */
export const TABLAS_DIAN: Record<'1' | '2' | '3', [string, string, string]> = {
  '1': [
    'facturacione_config_factura_transaccion_dian',
    'facturacione_resolucion_factura_dian',
    'facturacione_config_invoice',
  ],
  '2': [
    'facturacione_config_factura_pos_transaccion_dian',
    'facturacione_resolucion_factura_pos_dian',
    'facturacione_config_invoice_pos',
  ],
  '3': [
    'facturacione_config_borrador_transaccion_dian',
    'facturacione_resolucion_factura_borrador_dian',
    'facturacione_config_invoice_borrador',
  ],
};

/**
 * Lecturas del documento electrónico de una factura (el PDF DIAN de apipos) y
 * el link público. Consulta de LECTURA compuesta: junta factura, tercero,
 * resolución, cuentas y términos de pago como apipos (ver
 * docs/pendientes-equipo.md, deuda de dependencias). Tipos de PDO.
 */
@Injectable()
export class DocumentoDianRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async factura(id: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT f.rowid, f.ref, f.ref_client, f.type, f.fk_statut, f.datef, f.datec, f.date_lim_reglement,
              f.fk_soc, f.fk_cond_reglement, f.fk_mode_reglement, f.fk_account, f.multicurrency_code,
              f.total_ht, f.total_tva, f.total_ttc,
              fe.tipo_fac, fe.metodoPago, fe.orden_compra, fe.reteiva, fe.reteica, fe.retefuente,
              fe.ibua, fe.icui, fe.icl, fe.adv, fe.impuesto_consumo, fe.otros_impuestos
       FROM ${P}facture f
       LEFT JOIN ${P}facture_extrafields fe ON fe.fk_object = f.rowid
       WHERE f.rowid = ? LIMIT 1`,
      [id],
    );
    return f ?? null;
  }

  async transaccion(tabla: string, idFactura: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT cufe, cude, qr, date_creation, file_name FROM ${P}${tabla} WHERE fk_factura = ? LIMIT 1`,
      [idFactura],
    );
    return f ?? null;
  }

  async resolucion(
    tablaResolucion: string,
    tablaConfig: string,
    idFactura: number,
  ): Promise<Fila | null> {
    const [r] = await this.consultas.filas(
      `SELECT fk_config_resolution FROM ${P}${tablaResolucion} WHERE fk_facture = ? LIMIT 1`,
      [idFactura],
    );
    if (!r?.fk_config_resolution) return null;
    const [c] = await this.consultas.filas(
      `SELECT prefijo, resolucion, fecha_desde, fecha_hasta, de, a FROM ${P}${tablaConfig} WHERE rowid = ? LIMIT 1`,
      [r.fk_config_resolution],
    );
    return c ?? null;
  }

  async cliente(idTercero: unknown): Promise<Fila | null> {
    const [c] = await this.consultas.filas(
      `SELECT s.nom, s.siren, s.address, s.zip, s.town, s.phone, s.email, ct.label AS clasificacion
       FROM ${P}societe s
       LEFT JOIN ${P}societe_extrafields se ON se.fk_object = s.rowid
       LEFT JOIN ${P}c_clasificacion_tributaria ct ON ct.rowid = se.clasificacion_tributaria
       WHERE s.rowid = ? LIMIT 1`,
      [idTercero],
    );
    return c ?? null;
  }

  lineas(idFactura: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT fd.label, fd.description, p.label AS producto, fd.qty, fd.tva_tx, fd.total_tva,
              fd.localtax1_tx, fd.total_localtax1, fd.total_ttc, fd.special_code,
              u.short_label AS unidad_corta, u.label AS unidad
       FROM ${P}facturedet fd
       LEFT JOIN ${P}product p ON p.rowid = fd.fk_product
       LEFT JOIN ${P}c_units u ON u.rowid = fd.fk_unit
       WHERE fd.fk_facture = ?
       ORDER BY fd.rang, fd.rowid`,
      [idFactura],
    );
  }

  retencionesDeLineas(idFactura: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT d.total_ht, d.total_tva, de.retefuente, de.reteiva, de.ica
       FROM ${P}facturedet d
       INNER JOIN ${P}facturedet_extrafields de ON de.fk_object = d.rowid
       WHERE d.fk_facture = ?`,
      [idFactura],
    );
  }

  async cuentas(ids: number[]): Promise<Map<number, Fila>> {
    if (ids.length === 0) return new Map();
    const filas = await this.consultas.filas(
      `SELECT rowid, ref, label FROM ${P}bank_account WHERE rowid IN (${marcadores(ids.length)})`,
      ids,
    );
    return new Map(filas.map((f) => [Number(f.rowid), f]));
  }

  async terminoPago(id: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT code, nbjour FROM ${P}c_payment_term WHERE rowid = ? LIMIT 1`,
      [id],
    );
    return f ?? null;
  }

  async modoPago(id: number): Promise<Fila | null> {
    const [f] = await this.consultas.filas(
      `SELECT code, libelle FROM ${P}c_paiement WHERE id = ? LIMIT 1`,
      [id],
    );
    return f ?? null;
  }

  async clasificacionTributaria(id: number): Promise<unknown> {
    const [f] = await this.consultas.filas(
      `SELECT label FROM ${P}c_clasificacion_tributaria WHERE rowid = ? LIMIT 1`,
      [id],
    );
    return f?.label ?? null;
  }

  async idTerceroDeFactura(id: number): Promise<number | null> {
    const [f] = await this.consultas.filas(
      `SELECT fk_soc FROM ${P}facture WHERE rowid = ? LIMIT 1`,
      [id],
    );
    return f ? Number(f.fk_soc) : null;
  }

  // ------------------------------------------------------------ link público

  async tokenDeFactura(idFactura: number): Promise<string | null> {
    const [f] = await this.consultas.filas(
      `SELECT token FROM ${P}integros_facture_link WHERE fk_facture = ? LIMIT 1`,
      [idFactura],
    );
    return typeof f?.token === 'string' && f.token !== '' ? f.token : null;
  }

  /** INSERT IGNORE: si dos peticiones crean el link a la vez, gana la primera. */
  async crearToken(idFactura: number, token: string, fecha: string): Promise<void> {
    await this.consultas.filas(
      `INSERT IGNORE INTO ${P}integros_facture_link (fk_facture, token, date_creation) VALUES (?, ?, ?)`,
      [idFactura, token, fecha],
    );
  }

  /** Factura del token y registra el acceso, o null. */
  async usarToken(token: string, fecha: string): Promise<number | null> {
    const [f] = await this.consultas.filas(
      `SELECT rowid, fk_facture FROM ${P}integros_facture_link WHERE token = ? LIMIT 1`,
      [token],
    );
    if (!f) return null;
    await this.consultas.filas(
      `UPDATE ${P}integros_facture_link SET ultimo_acceso = ?, accesos = accesos + 1 WHERE rowid = ?`,
      [fecha, f.rowid],
    );
    return Number(f.fk_facture);
  }

  async registrarEnvio(e: {
    idFactura: number;
    canal: string;
    destino: string;
    idUsuario: number | null;
    idTercero: number | null;
    exito: boolean;
    error: string | null;
    url: string | null;
    fecha: string;
  }): Promise<void> {
    await this.consultas.filas(
      `INSERT INTO ${P}integros_facture_envio (fk_facture, canal, destino, fk_user, fk_soc, success, error, url, date_creation)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        e.idFactura,
        e.canal,
        e.destino,
        e.idUsuario,
        e.idTercero,
        e.exito ? 1 : 0,
        e.error,
        e.url,
        e.fecha,
      ],
    );
  }
}
