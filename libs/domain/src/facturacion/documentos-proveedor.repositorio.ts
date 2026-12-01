import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { DocumentoCliente } from './documentos-cliente.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Factura de proveedor sin pagar, con sus pagos sumados (texto decimal). */
export interface FacturaProveedorPendiente {
  total: string;
  pagos: string;
  fechaLimite: string | null;
}

/**
 * Lectura de los documentos de compra de un proveedor para la pestaña Proveedor (fourn/card.php):
 * pedidos y facturas de proveedor (últimos y cuántos hay) y facturas sin pagar. Solo lectura, con
 * LIMIT en la base (Dolibarr traía todas las facturas y pintaba 3).
 */
@Injectable()
export class DocumentosProveedorRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  private static readonly aDocumento = (f: Fila): DocumentoCliente => ({
    id: n(f.id),
    ref: texto(f.ref) ?? '',
    fecha: texto(f.fecha),
    fechaLimite: texto(f.fechaLimite),
    totalSinIva: texto(f.total) ?? '0.00',
    estado: n(f.estado),
    pagado: texto(f.pagado),
    pagada: n(f.paye) === 1,
  });

  async pedidos(idTercero: number, entity: number, limite: number) {
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS n,
              CAST(COALESCE(SUM(CASE WHEN fk_statut IN (1, 2, 3, 4) THEN total_ht END), 0) AS DECIMAL(24,2)) AS abiertos,
              SUM(fk_statut = 5 AND billed = 0) AS porFacturar
            FROM ${t('commande_fournisseur')} WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})`,
      ),
      this.filas(
        sql`SELECT rowid AS id, ref, DATE_FORMAT(date_commande, '%Y-%m-%d') AS fecha,
              CAST(total_ht AS DECIMAL(24,2)) AS total, fk_statut AS estado
            FROM ${t('commande_fournisseur')} WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})
            ORDER BY date_commande DESC, rowid DESC LIMIT ${limite}`,
      ),
    ]);
    return {
      cantidad: n(conteo[0]?.n),
      totalAbiertos: texto(conteo[0]?.abiertos) ?? '0.00',
      porFacturar: n(conteo[0]?.porFacturar),
      ultimos: filas.map(DocumentosProveedorRepositorio.aDocumento),
    };
  }

  async facturas(idTercero: number, entity: number, limite: number) {
    const [conteo, filas] = await Promise.all([
      this.filas(
        sql`SELECT COUNT(*) AS n FROM ${t('facture_fourn')}
            WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity})`,
      ),
      this.filas(
        sql`SELECT f.rowid AS id, CONCAT(f.ref, IF(f.ref_supplier <> '', CONCAT(' · ', f.ref_supplier), '')) AS ref,
              DATE_FORMAT(f.datef, '%Y-%m-%d') AS fecha,
              DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS fechaLimite,
              CAST(f.total_ht AS DECIMAL(24,2)) AS total, f.fk_statut AS estado, f.paye,
              (SELECT CAST(COALESCE(SUM(pf.amount), 0) AS DECIMAL(24,2))
                 FROM ${t('paiementfourn_facturefourn')} pf WHERE pf.fk_facturefourn = f.rowid) AS pagado
            FROM ${t('facture_fourn')} f WHERE f.fk_soc = ${idTercero} AND f.entity IN (0, ${entity})
            ORDER BY f.datef DESC, f.rowid DESC LIMIT ${limite}`,
      ),
    ]);
    return {
      cantidad: n(conteo[0]?.n),
      ultimos: filas.map(DocumentosProveedorRepositorio.aDocumento),
    };
  }

  /**
   * Facturas de proveedor sin pagar (validadas, no abandonadas), con pagos y notas crédito de
   * proveedor aplicadas, para el saldo pendiente (getOutstandingBills('supplier')).
   */
  async pendientes(idTercero: number, entity: number): Promise<FacturaProveedorPendiente[]> {
    const filas = await this.filas(
      sql`SELECT CAST(f.total_ttc AS DECIMAL(24,8)) AS total,
            CAST(
              (SELECT COALESCE(SUM(pf.amount), 0) FROM ${t('paiementfourn_facturefourn')} pf
                 WHERE pf.fk_facturefourn = f.rowid)
              + (SELECT COALESCE(SUM(re.amount_ttc), 0) FROM ${t('societe_remise_except')} re
                 WHERE re.fk_invoice_supplier = f.rowid)
            AS DECIMAL(24,8)) AS pagos,
            DATE_FORMAT(f.date_lim_reglement, '%Y-%m-%d') AS fechaLimite
          FROM ${t('facture_fourn')} f
          WHERE f.fk_soc = ${idTercero} AND f.entity IN (0, ${entity})
            AND f.paye = 0 AND f.fk_statut NOT IN (0, 3)`,
    );
    return filas.map((f) => ({
      total: texto(f.total) ?? '0',
      pagos: texto(f.pagos) ?? '0',
      fechaLimite: texto(f.fechaLimite),
    }));
  }

  /** Descuentos absolutos de proveedor sin usar (discount_type = 1). */
  async descuentosDisponibles(idTercero: number, entity: number): Promise<string> {
    const [f] = await this.filas(
      sql`SELECT CAST(COALESCE(SUM(amount_ttc), 0) AS DECIMAL(24,2)) AS total
          FROM ${t('societe_remise_except')}
          WHERE fk_soc = ${idTercero} AND entity IN (0, ${entity}) AND discount_type = 1
            AND fk_invoice_supplier IS NULL AND fk_invoice_supplier_line IS NULL`,
    );
    return texto(f?.total) ?? '0.00';
  }
}
