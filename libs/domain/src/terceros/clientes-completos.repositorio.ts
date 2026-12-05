import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;
const marcas = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/**
 * Modelo de lectura de GET integrosone/app/clientesCompletos
 * (ClientesService::clientesCompletos de apipos): clientes activos con su
 * ciudad, CIIU, extrafields, contactos, últimos movimientos (propuestas,
 * órdenes y facturas) y cartera vencida.
 *
 * Excepción consciente a "un dominio no consulta tablas de otro" (como
 * CatalogoPosRepositorio): es la foto completa del cliente que sincroniza la
 * APK, en consultas de solo lectura con el mismo criterio que las de apipos.
 * Ver docs/pendientes-equipo.md (deuda técnica).
 */
@Injectable()
export class ClientesCompletosRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  private en(sql: string, ids: unknown[], extra: unknown[] = []): Promise<Fila[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.consultas.filas(sql.replace('(:ids)', `(${marcas(ids.length)})`), [
      ...ids,
      ...extra,
    ]);
  }

  async clientesDeAsesor(idUsuario: number): Promise<number[]> {
    const filas = await this.consultas.filas(
      `SELECT fk_soc FROM ${P}societe_commerciaux WHERE fk_user = ? ORDER BY rowid`,
      [idUsuario],
    );
    return [...new Set(filas.map((f) => Number(f.fk_soc)))];
  }

  clientes(ids: number[] | null): Promise<Fila[]> {
    const columnas = `rowid, nom, name_alias, code_client, siren, siret, address, zip, phone, phone_mobile, fax,
      email, url, client, fournisseur, remise_client, price_level, outstanding_limit, cond_reglement,
      mode_reglement, tva_assuj, note_private, note_public, status, ape`;
    const base = `SELECT ${columnas} FROM ${P}societe WHERE status = 1 AND client IN (1, 2, 3) AND entity = 1`;
    if (ids === null) return this.consultas.filas(`${base} ORDER BY rowid`);
    return this.en(`${base} AND rowid IN (:ids) ORDER BY rowid`, ids);
  }

  ciudades(codigos: string[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, code, ciudad FROM ${P}c_ciudades_fe WHERE code IN (:ids) ORDER BY rowid`,
      codigos,
    );
  }

  ciius(codigos: string[]): Promise<Fila[]> {
    return this.en(
      `SELECT codigo, agrupacion FROM ${P}c_codigos_ciiu WHERE codigo IN (:ids)`,
      codigos,
    );
  }

  extrafields(ids: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT fk_object, clasificacion_tributaria, fk_reteiva, retefuente, reteica, reteiva, cupo_base,
              cupo_actual, dias_plazo_cupo, fk_depto, aplica_puntos, por_actualizar
         FROM ${P}societe_extrafields WHERE fk_object IN (:ids) ORDER BY rowid`,
      ids,
    );
  }

  clasificacionesTributarias(): Promise<Fila[]> {
    return this.consultas.filas(`SELECT rowid, label FROM ${P}c_clasificacion_tributaria`);
  }

  diasCondicionesPago(): Promise<Fila[]> {
    return this.consultas.filas(`SELECT rowid, nbjour FROM ${P}c_payment_term`);
  }

  /** Facturas validadas sin pagar con vencimiento anterior a `hoy` ('YYYY-MM-DD'). */
  facturasVencidas(ids: number[], hoy: string): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, ref, fk_soc, datef, date_lim_reglement, fk_cond_reglement, total_ttc
         FROM ${P}facture
        WHERE fk_soc IN (:ids) AND fk_statut = 1 AND paye = 0
          AND COALESCE(date_lim_reglement, DATE_ADD(datef, INTERVAL COALESCE((SELECT pt.nbjour FROM ${P}c_payment_term pt
                WHERE pt.rowid = fk_cond_reglement), 0) DAY)) < ?
        ORDER BY rowid`,
      ids,
      [hoy],
    );
  }

  pagos(idsFactura: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT fk_facture, amount FROM ${P}paiement_facture WHERE fk_facture IN (:ids) ORDER BY rowid`,
      idsFactura,
    );
  }

  contactos(ids: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, fk_soc, lastname, firstname, poste, phone, phone_mobile, email
         FROM ${P}socpeople WHERE fk_soc IN (:ids) AND statut = 1 ORDER BY rowid`,
      ids,
    );
  }

  dniDeContactos(ids: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT fk_object, dni FROM ${P}socpeople_extrafields WHERE fk_object IN (:ids) ORDER BY rowid`,
      ids,
    );
  }

  propuestas(ids: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT p.rowid, p.ref, p.fk_soc, p.datep AS fecha, p.fk_statut, p.total_ht, p.total_ttc, p.fk_user_author,
              (SELECT st.label FROM ${P}c_propalst st WHERE st.id = p.fk_statut LIMIT 1) AS estado_label
         FROM ${P}propal p WHERE p.fk_soc IN (:ids) ORDER BY p.rowid`,
      ids,
    );
  }

  ordenes(ids: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, ref, fk_soc, date_commande AS fecha, fk_statut, total_ht, total_ttc, fk_user_author
         FROM ${P}commande WHERE fk_soc IN (:ids) ORDER BY rowid`,
      ids,
    );
  }

  facturas(ids: number[]): Promise<Fila[]> {
    return this.en(
      `SELECT rowid, ref, fk_soc, datef AS fecha, fk_statut, total_ht, total_ttc, fk_user_author
         FROM ${P}facture WHERE fk_soc IN (:ids) ORDER BY rowid`,
      ids,
    );
  }

  vendedores(ids: number[]): Promise<Fila[]> {
    return this.en(`SELECT rowid, firstname, lastname FROM ${P}user WHERE rowid IN (:ids)`, ids);
  }
}
