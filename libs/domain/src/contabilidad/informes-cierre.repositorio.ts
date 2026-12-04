import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { sqlEsCierreAnual } from './revision-cierre.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const lista = (valores: readonly string[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );
/** Filtro opcional por doc_type (alcance por grupos). */
const filtroTipos = (tipos: readonly string[] | null, alias = ''): SQL =>
  tipos === null
    ? sql``
    : tipos.length
      ? sql` AND ${sql.raw(alias)}doc_type IN (${lista(tipos)})`
      : sql` AND 1 = 0`;

export interface DocumentoTardio {
  docType: string;
  ref: string;
  fecha: string;
  registrado: string;
}

/** Documento de ejemplo para la simulación del cierre. */
export interface FacturaEjemplo {
  ref: string;
  fecha: string;
  total: string;
  tercero: string;
  origen: string;
}

export interface MovimientoEjemplo {
  docType: string;
  ref: string;
  fecha: string;
  total: string;
}

export interface SaldoTop {
  cuenta: string;
  nombre: string;
  debito: string;
  credito: string;
}

export interface TotalesFoto {
  movimientos: number;
  documentos: number;
  debito: string;
  credito: string;
  hash: string;
}

export interface SaldoActa {
  cuenta: string;
  nombre: string;
  debito: string;
  credito: string;
  movimientos: number;
}

/** Saldos del anexo: anterior al periodo, y débitos y créditos de la foto. */
export interface SaldoAnexo {
  cuenta: string;
  nombre: string;
  anterior: string;
  debito: string;
  credito: string;
}

export interface SaldoTerceroAnexo extends SaldoAnexo {
  idTercero: number;
  nit: string;
  tercero: string;
}

export interface ConsecutivoAnexo {
  docType: string;
  cantidad: number;
  primero: string;
  ultimo: string;
  debito: string;
  credito: string;
}

/** Bloqueo del anexo: periodo, alcance y foto. */
export interface BloqueoAnexo {
  entidad: number;
  desde: string;
  hasta: string;
  periodo13: boolean;
  docTypes: readonly string[] | null;
  idFoto: number;
}

/**
 * Lecturas de los informes del cierre (integros: periodo_bloqueo_tardios, _simulacion,
 * _acta_anexo y el acta de periodo_bloqueo_gestion): documentos tardíos, casos de la simulación,
 * acta y anexo. Solo SELECT. Deuda: lee facturas, terceros, usuarios y el plan de cuentas de
 * otros dominios mientras no tengan servicio de lectura; docs/pendientes-equipo.md.
 */
@Injectable()
export class InformesCierreRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /* ---------- Documentos tardíos ---------- */

  /**
   * Documentos del mes por doc_type cuyo asiento se registró desde `limite` (el día siguiente al
   * fin del mes): integrosTardiosConteoMes.
   */
  async tardiosPorTipo(
    entidad: number,
    desde: string,
    hasta: string,
    limite: string,
  ): Promise<Map<string, number>> {
    const f = await this.filas(sql`
      SELECT t.doc_type, COUNT(*) AS n FROM (
        SELECT doc_type, piece_num, MIN(date_creation) AS registrado
          FROM ${t('integros_accounting_bookkeeping')}
         WHERE entity = ${entidad} AND doc_date BETWEEN ${desde} AND ${hasta}
         GROUP BY doc_type, piece_num) t
       WHERE t.registrado >= ${limite}
       GROUP BY t.doc_type`);
    return new Map(f.map((o) => [s(o.doc_type), n(o.n)]));
  }

  /** integrosTardiosDetalle: los más recientes primero; docTypes null = todos. */
  async tardiosDetalle(
    entidad: number,
    desde: string,
    hasta: string,
    limite: string,
    docTypes: readonly string[] | null,
    maximo: number,
  ): Promise<DocumentoTardio[]> {
    const f = await this.filas(sql`
      SELECT * FROM (
        SELECT doc_type, piece_num, MAX(doc_ref) AS ref, MIN(doc_date) AS fecha,
               MIN(date_creation) AS registrado
          FROM ${t('integros_accounting_bookkeeping')}
         WHERE entity = ${entidad} AND doc_date BETWEEN ${desde} AND ${hasta}${filtroTipos(docTypes)}
         GROUP BY doc_type, piece_num) t
       WHERE t.registrado >= ${limite}
       ORDER BY t.registrado DESC, t.doc_type, t.piece_num DESC
       LIMIT ${sql.raw(String(Math.trunc(maximo)))}`);
    return f.map((o) => ({
      docType: s(o.doc_type),
      ref: s(o.ref),
      fecha: s(o.fecha),
      registrado: s(o.registrado),
    }));
  }

  /* ---------- Simulación ---------- */

  /** La factura de venta contabilizada más grande del periodo. */
  async ventaMayor(entidad: number, desde: string, hasta: string): Promise<FacturaEjemplo | null> {
    const [o] = await this.filas(sql`
      SELECT f.ref, f.datef, CAST(f.total_ttc AS DECIMAL(24,8)) AS total, s.nom
        FROM ${t('facture')} f LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
       WHERE f.entity = ${entidad} AND f.type = 0 AND f.fk_statut IN (1, 2)
         AND f.datef BETWEEN ${desde} AND ${hasta}
         AND EXISTS (SELECT 1 FROM ${t('integros_accounting_bookkeeping')} b
                      WHERE b.piece_num = f.rowid AND b.doc_type = 'customer_invoice')
       ORDER BY f.total_ttc DESC, f.rowid
       LIMIT 1`);
    return o ? factura(o, 'venta') : null;
  }

  /** Un borrador del periodo: primero las ventas, luego las compras. */
  async borrador(entidad: number, desde: string, hasta: string): Promise<FacturaEjemplo | null> {
    const [o] = await this.filas(sql`
      SELECT * FROM (
        SELECT f.ref, f.datef, CAST(f.total_ttc AS DECIMAL(24,8)) AS total, s.nom,
               'venta' AS origen, 0 AS orden, f.rowid
          FROM ${t('facture')} f LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
         WHERE f.entity = ${entidad} AND f.fk_statut = 0 AND f.datef BETWEEN ${desde} AND ${hasta}
        UNION ALL
        SELECT f.ref, f.datef, CAST(f.total_ttc AS DECIMAL(24,8)), s.nom, 'compra', 1, f.rowid
          FROM ${t('facture_fourn')} f LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
         WHERE f.entity = ${entidad} AND f.fk_statut = 0 AND f.datef BETWEEN ${desde} AND ${hasta}
      ) t ORDER BY orden, rowid LIMIT 1`);
    return o ? factura(o, s(o.origen)) : null;
  }

  /** La factura de compra validada más grande del periodo. */
  async compraMayor(entidad: number, desde: string, hasta: string): Promise<FacturaEjemplo | null> {
    const [o] = await this.filas(sql`
      SELECT COALESCE(NULLIF(f.ref_supplier, ''), f.ref) AS ref, f.datef,
             CAST(f.total_ttc AS DECIMAL(24,8)) AS total, s.nom
        FROM ${t('facture_fourn')} f LEFT JOIN ${t('societe')} s ON s.rowid = f.fk_soc
       WHERE f.entity = ${entidad} AND f.type = 0 AND f.fk_statut IN (1, 2)
         AND f.datef BETWEEN ${desde} AND ${hasta}
       ORDER BY f.total_ttc DESC, f.rowid
       LIMIT 1`);
    return o ? factura(o, 'compra') : null;
  }

  /** El documento de tesorería o nota contable más grande del periodo (por débitos). */
  async tesoreriaMayor(
    entidad: number,
    desde: string,
    hasta: string,
  ): Promise<MovimientoEjemplo | null> {
    const [o] = await this.filas(sql`
      SELECT b.doc_type, MAX(b.doc_ref) AS ref, MIN(b.doc_date) AS fecha,
             CAST(SUM(b.debit) AS DECIMAL(24,8)) AS total
        FROM ${t('integros_accounting_bookkeeping')} b
       WHERE b.entity = ${entidad}
         AND b.doc_type IN ('recibo_caja', 'certificado_egreso', 'comprobante_egreso', 'nota_contable')
         AND b.doc_date BETWEEN ${desde} AND ${hasta}
       GROUP BY b.doc_type, b.piece_num
       ORDER BY SUM(b.debit) DESC, b.doc_type, b.piece_num
       LIMIT 1`);
    return o
      ? { docType: s(o.doc_type), ref: s(o.ref), fecha: s(o.fecha), total: s(o.total) || '0' }
      : null;
  }

  /** integrosSimulacionSaldosTop: las 10 cuentas con más movimiento del periodo. */
  async saldosTop(entidad: number, desde: string, hasta: string): Promise<SaldoTop[]> {
    const f = await this.filas(sql`
      SELECT numero_compte AS cuenta, MAX(label_compte) AS nombre,
             CAST(ROUND(SUM(debit), 2) AS DECIMAL(24,2)) AS debito,
             CAST(ROUND(SUM(credit), 2) AS DECIMAL(24,2)) AS credito
        FROM ${t('integros_accounting_bookkeeping')}
       WHERE entity = ${entidad} AND doc_date BETWEEN ${desde} AND ${hasta}
       GROUP BY numero_compte
       ORDER BY SUM(debit) + SUM(credit) DESC, numero_compte
       LIMIT 10`);
    return f.map((o) => ({
      cuenta: s(o.cuenta),
      nombre: s(o.nombre),
      debito: s(o.debito) || '0',
      credito: s(o.credito) || '0',
    }));
  }

  /* ---------- Acta ---------- */

  /** {"fecha": ..., "revision": ...} guardado al bloquear (integrosPeriodoRevisionGuardada). */
  async revisionJson(idBloqueo: number): Promise<string | null> {
    const [o] = await this.filas(sql`
      SELECT revision_json FROM ${t('integros_periodo_bloqueo')} WHERE rowid = ${idBloqueo}`);
    return o?.revision_json ? s(o.revision_json) : null;
  }

  async totalesFoto(idFoto: number): Promise<TotalesFoto | null> {
    const [o] = await this.filas(sql`
      SELECT nb_movimientos, nb_documentos, CAST(total_debito AS DECIMAL(24,8)) AS debito,
             CAST(total_credito AS DECIMAL(24,8)) AS credito, hash
        FROM ${t('integros_periodo_bloqueo_foto')} WHERE rowid = ${idFoto}`);
    if (!o) return null;
    return {
      movimientos: n(o.nb_movimientos),
      documentos: n(o.nb_documentos),
      debito: s(o.debito) || '0',
      credito: s(o.credito) || '0',
      hash: s(o.hash),
    };
  }

  /**
   * Saldos por cuenta de la foto con el nombre del plan de cuentas o, si no está, el del libro.
   * Corrige integros: el nombre del libro se buscaba en todas las entidades.
   */
  async saldosActa(idFoto: number, entidad: number): Promise<SaldoActa[]> {
    const f = await this.filas(sql`
      SELECT s.numero_compte, CAST(SUM(s.debito) AS DECIMAL(24,8)) AS debito,
             CAST(SUM(s.credito) AS DECIMAL(24,8)) AS credito, SUM(s.nb_mov) AS nb_mov,
             COALESCE((SELECT a.label FROM ${t('accounting_account')} a
                        WHERE a.account_number = s.numero_compte AND a.entity IN (0, ${entidad})
                        ORDER BY a.rowid LIMIT 1),
                      (SELECT k.label_compte FROM ${t('integros_accounting_bookkeeping')} k
                        WHERE k.numero_compte = s.numero_compte AND k.entity = ${entidad}
                          AND k.label_compte <> '' LIMIT 1)) AS nombre
        FROM ${t('integros_periodo_bloqueo_foto_saldo')} s
       WHERE s.fk_foto = ${idFoto}
       GROUP BY s.numero_compte
       ORDER BY s.numero_compte`);
    return f.map((o) => ({
      cuenta: s(o.numero_compte),
      nombre: s(o.nombre).trim(),
      debito: s(o.debito) || '0',
      credito: s(o.credito) || '0',
      movimientos: n(o.nb_mov),
    }));
  }

  /* ---------- Anexo ---------- */

  /** Lo de antes del periodo; en el periodo 13, todo el año sin el asiento de cierre. */
  private antes(b: BloqueoAnexo): SQL {
    return b.periodo13
      ? sql`doc_date <= ${b.hasta} AND NOT ${sqlEsCierreAnual()}`
      : sql`doc_date < ${b.desde}`;
  }

  /** Hoja 1: saldo anterior del libro y movimientos de la foto, por cuenta auxiliar. */
  async saldosAnexoCuenta(b: BloqueoAnexo): Promise<SaldoAnexo[]> {
    const tipos = filtroTipos(b.docTypes);
    const f = await this.filas(sql`
      SELECT c.cuenta, COALESCE(MAX(c.nombre), '') AS nombre,
             CAST(SUM(c.ant) AS DECIMAL(24,8)) AS ant, CAST(SUM(c.deb) AS DECIMAL(24,8)) AS deb,
             CAST(SUM(c.cre) AS DECIMAL(24,8)) AS cre
        FROM (
          SELECT numero_compte AS cuenta, NULL AS nombre, SUM(debit) - SUM(credit) AS ant, 0 AS deb, 0 AS cre
            FROM ${t('integros_accounting_bookkeeping')}
           WHERE entity = ${b.entidad} AND ${this.antes(b)}${tipos}
           GROUP BY numero_compte
          UNION ALL
          SELECT numero_compte, NULL, 0, SUM(debito), SUM(credito)
            FROM ${t('integros_periodo_bloqueo_foto_saldo')} WHERE fk_foto = ${b.idFoto}
           GROUP BY numero_compte
          UNION ALL
          SELECT numero_compte, MAX(label_compte), 0, 0, 0
            FROM ${t('integros_accounting_bookkeeping')}
           WHERE entity = ${b.entidad} AND doc_date BETWEEN ${b.desde} AND ${b.hasta}${tipos}
           GROUP BY numero_compte
        ) c
       GROUP BY c.cuenta
      HAVING ABS(SUM(c.ant)) >= 0.01 OR ABS(SUM(c.deb)) >= 0.01 OR ABS(SUM(c.cre)) >= 0.01
       ORDER BY c.cuenta`);
    return f.map((o) => ({
      cuenta: s(o.cuenta),
      nombre: s(o.nombre),
      anterior: s(o.ant) || '0',
      debito: s(o.deb) || '0',
      credito: s(o.cre) || '0',
    }));
  }

  /**
   * Hoja 2: lo mismo por cuenta y tercero, con el nombre del plan de cuentas y el tercero (o el
   * usuario, en los asientos de nómina y viáticos).
   */
  async saldosAnexoTercero(b: BloqueoAnexo): Promise<SaldoTerceroAnexo[]> {
    const tipos = filtroTipos(b.docTypes);
    const f = await this.filas(sql`
      SELECT c.cuenta, c.tercero, CAST(SUM(c.ant) AS DECIMAL(24,8)) AS ant,
             CAST(SUM(c.deb) AS DECIMAL(24,8)) AS deb, CAST(SUM(c.cre) AS DECIMAL(24,8)) AS cre,
             (SELECT a.label FROM ${t('accounting_account')} a
               WHERE a.account_number = c.cuenta AND a.entity IN (0, ${b.entidad})
               ORDER BY a.rowid LIMIT 1) AS nombre_plan,
             s.nom, s.siren,
             TRIM(CONCAT(COALESCE(u.firstname, ''), ' ', COALESCE(u.lastname, ''))) AS usuario
        FROM (
          SELECT numero_compte AS cuenta, COALESCE(fk_tercero, 0) AS tercero,
                 SUM(debit) - SUM(credit) AS ant, 0 AS deb, 0 AS cre
            FROM ${t('integros_accounting_bookkeeping')}
           WHERE entity = ${b.entidad} AND ${this.antes(b)}${tipos}
           GROUP BY numero_compte, COALESCE(fk_tercero, 0)
          UNION ALL
          SELECT numero_compte, COALESCE(fk_tercero, 0), 0, SUM(debito), SUM(credito)
            FROM ${t('integros_periodo_bloqueo_foto_saldo')} WHERE fk_foto = ${b.idFoto}
           GROUP BY numero_compte, COALESCE(fk_tercero, 0)
        ) c
        LEFT JOIN ${t('societe')} s ON s.rowid = c.tercero
        LEFT JOIN ${t('user')} u ON u.rowid = c.tercero AND s.rowid IS NULL
       GROUP BY c.cuenta, c.tercero
      HAVING ABS(SUM(c.ant)) >= 0.01 OR ABS(SUM(c.deb)) >= 0.01 OR ABS(SUM(c.cre)) >= 0.01
       ORDER BY c.cuenta, s.nom, c.tercero`);
    return f.map((o) => ({
      cuenta: s(o.cuenta),
      nombre: s(o.nombre_plan),
      idTercero: n(o.tercero),
      nit: s(o.siren),
      tercero: s(o.nom) || s(o.usuario),
      anterior: s(o.ant) || '0',
      debito: s(o.deb) || '0',
      credito: s(o.cre) || '0',
    }));
  }

  /** integrosAnexoNombresCuenta: nombre de cada cuenta como quedó en el libro hasta el periodo. */
  async nombresCuentaLibro(b: BloqueoAnexo): Promise<Map<string, string>> {
    const f = await this.filas(sql`
      SELECT numero_compte, MAX(label_compte) AS nombre
        FROM ${t('integros_accounting_bookkeeping')}
       WHERE entity = ${b.entidad} AND doc_date <= ${b.hasta}${filtroTipos(b.docTypes)}
       GROUP BY numero_compte`);
    return new Map(f.map((o) => [s(o.numero_compte), s(o.nombre)]));
  }

  /** Hoja 3: documentos de la foto por tipo, con el primero y el último. */
  async consecutivos(idFoto: number): Promise<ConsecutivoAnexo[]> {
    const f = await this.filas(sql`
      SELECT d.doc_type, COUNT(*) AS n, CAST(SUM(d.debito) AS DECIMAL(24,8)) AS deb,
             CAST(SUM(d.credito) AS DECIMAL(24,8)) AS cre,
             (SELECT x.doc_ref FROM ${t('integros_periodo_bloqueo_foto_doc')} x
               WHERE x.fk_foto = d.fk_foto AND x.doc_type = d.doc_type
               ORDER BY x.piece_num LIMIT 1) AS primero,
             (SELECT x.doc_ref FROM ${t('integros_periodo_bloqueo_foto_doc')} x
               WHERE x.fk_foto = d.fk_foto AND x.doc_type = d.doc_type
               ORDER BY x.piece_num DESC LIMIT 1) AS ultimo
        FROM ${t('integros_periodo_bloqueo_foto_doc')} d
       WHERE d.fk_foto = ${idFoto}
       GROUP BY d.fk_foto, d.doc_type
       ORDER BY d.doc_type`);
    return f.map((o) => ({
      docType: s(o.doc_type),
      cantidad: n(o.n),
      primero: s(o.primero),
      ultimo: s(o.ultimo),
      debito: s(o.deb) || '0',
      credito: s(o.cre) || '0',
    }));
  }
}

function factura(o: Fila, origen: string): FacturaEjemplo {
  return {
    ref: s(o.ref),
    fecha: s(o.datef),
    total: s(o.total) || '0',
    tercero: s(o.nom),
    origen,
  };
}
