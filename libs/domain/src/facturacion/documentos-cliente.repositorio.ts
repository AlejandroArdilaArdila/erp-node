import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Documento de venta en el resumen de un cliente. Montos: texto decimal con 2 decimales. */
export interface DocumentoCliente {
  id: number;
  ref: string;
  /** 'Y-m-d'. */
  fecha: string | null;
  /** Facturas: vencimiento; cotizaciones: fin de validez. */
  fechaLimite: string | null;
  totalSinIva: string;
  estado: number;
  /** Facturas: pagado (pagos); las demás, null. */
  pagado: string | null;
  /** Facturas: pagada (paye = 1). */
  pagada: boolean;
}

export interface ConteoDocumentos {
  cantidad: number;
  ultimos: DocumentoCliente[];
}

/**
 * Lectura de los documentos de venta de un cliente para la pestaña Cliente (comm/card.php):
 * cotizaciones, pedidos y facturas (los últimos y cuántos hay) y descuentos disponibles.
 * Consultas con LIMIT en la base (Dolibarr traía todo y cortaba en PHP). Solo lectura.
 *
 * Deuda conocida: llx_commande es del dominio pedidos, que importa terceros; se lee aquí como
 * modelo de lectura (igual que clientesCompletos), ver docs/pendientes-equipo.md.
 */
@Injectable()
export class DocumentosClienteRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private static readonly aDocumento = (f: Fila): DocumentoCliente => {
    return {
      id: n(f.id),
      ref: texto(f.ref) ?? '',
      fecha: texto(f.fecha),
      fechaLimite: texto(f.fechaLimite),
      totalSinIva: texto(f.total) ?? '0.00',
      estado: n(f.estado),
      pagado: texto(f.pagado),
      pagada: n(f.paye) === 1,
    };
  };

  async cotizaciones(idTercero: number, entity: number, limite: number) {
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS n,
              CAST(COALESCE(SUM(CASE WHEN fk_statut = 1 THEN total_ht END), 0) AS DECIMAL(24,2)) AS abiertas
            FROM ${t('propal')} WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})`,
      ),
      this.filas(
        sql`SELECT rowid AS id, ref, DATE_FORMAT(datep, '%Y-%m-%d') AS fecha,
              DATE_FORMAT(fin_validite, '%Y-%m-%d') AS fechaLimite,
              CAST(total_ht AS DECIMAL(24,2)) AS total, fk_statut AS estado
            FROM ${t('propal')} WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})
            ORDER BY datep DESC, rowid DESC LIMIT ${limite}`,
      ),
    ]);
    return {
      cantidad: n(conteo[0]?.n),
      totalAbiertas: texto(conteo[0]?.abiertas) ?? '0.00',
      ultimos: filas.map(DocumentosClienteRepositorio.aDocumento),
    };
  }

  async pedidos(idTercero: number, entity: number, limite: number) {
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS n,
              CAST(COALESCE(SUM(CASE WHEN fk_statut IN (1, 2) THEN total_ht END), 0) AS DECIMAL(24,2)) AS enCurso,
              SUM(fk_statut IN (1, 2) OR (fk_statut = 3 AND facture = 0)) AS porFacturar
            FROM ${t('commande')} WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})`,
      ),
      this.filas(
        sql`SELECT rowid AS id, ref, DATE_FORMAT(date_commande, '%Y-%m-%d') AS fecha,
              CAST(total_ht AS DECIMAL(24,2)) AS total, fk_statut AS estado
            FROM ${t('commande')} WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})
            ORDER BY date_commande DESC, rowid DESC LIMIT ${limite}`,
      ),
    ]);
    return {
      cantidad: n(conteo[0]?.n),
      totalEnCurso: texto(conteo[0]?.enCurso) ?? '0.00',
      porFacturar: n(conteo[0]?.porFacturar),
      ultimos: filas.map(DocumentosClienteRepositorio.aDocumento),
    };
  }

  async facturas(idTercero: number, entity: number, limite: number) {
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS n FROM ${t('facture')}
            WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})`,
      ),
      this.filas(
        sql`SELECT f.rowid AS id, f.ref, DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
              DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS fechaLimite,
              CAST(f.total_ht AS DECIMAL(24,2)) AS total, f.fk_statut AS estado, f.paye,
              (SELECT CAST(COALESCE(SUM(pf.amount), 0) AS DECIMAL(24,2))
                 FROM ${t('paiement_facture')} pf WHERE pf.fk_facture = f.rowid) AS pagado
            FROM ${t('facture')} f WHERE f.fk_soc = ${idTercero} AND f.entity IN (0, ${entity})
            ORDER BY f.datef DESC, f.rowid DESC LIMIT ${limite}`,
      ),
    ]);
    return {
      cantidad: n(conteo[0]?.n),
      ultimos: filas.map(DocumentosClienteRepositorio.aDocumento),
    };
  }

  /** Descuentos absolutos del cliente sin usar (llx_societe_remise_except), total con IVA. */
  async descuentosDisponibles(idTercero: number, entity: number): Promise<string> {
    const [f] = await this.filas(
      sql`SELECT CAST(COALESCE(SUM(amount_ttc), 0) AS DECIMAL(24,2)) AS total
          FROM ${t('societe_remise_except')}
          WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity}) AND discount_type = 0
            AND fk_facture IS NULL AND fk_facture_line IS NULL`,
    );
    return texto(f?.total) ?? '0.00';
  }
}
