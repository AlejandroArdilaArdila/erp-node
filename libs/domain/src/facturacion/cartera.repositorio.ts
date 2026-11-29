import { Inject, Injectable } from '@nestjs/common';
import {
  descuentosExcepcionales,
  facturas,
  LEGACY_DB,
  type LegacyDb,
  pagosFactura,
} from '@erp/database';
import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';

/** Factura con saldo posiblemente pendiente, con sus abonos sumados en decimal exacto. */
export interface FacturaCartera {
  id: number;
  idCliente: number;
  ref: string;
  /** total_ttc, texto decimal. */
  total: string;
  /** 'Y-m-d' o null. */
  fecha: string | null;
  fechaLimite: string | null;
  idCondicionPago: number;
  /** Suma de llx_paiement_facture.amount, texto decimal. */
  pagos: string;
  /** Suma de llx_societe_remise_except.amount_ttc (notas crédito aplicadas), texto decimal. */
  notasCredito: string;
}

/** Cartera de clientes: facturas no pagadas. Solo lectura. */
@Injectable()
export class CarteraRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * Facturas no pagadas (paye = 0) de esos clientes, que no son borrador ni
   * abandonadas y no quedaron cerradas por reemplazo, de la más nueva a la más
   * vieja. El filtro de reemplazo se escribe igual que en apipos: con
   * `close_code` NULL, una factura con fk_statut 2 queda fuera.
   */
  async noPagadasDe(idsClientes: number[]): Promise<FacturaCartera[]> {
    if (idsClientes.length === 0) return [];
    const pagos = sql<
      string | null
    >`(select cast(sum(${pagosFactura.amount}) as decimal(24,8)) from ${pagosFactura} where ${pagosFactura.fkFacture} = ${facturas.rowid})`;
    const notas = sql<
      string | null
    >`(select cast(sum(${descuentosExcepcionales.amountTtc}) as decimal(24,8)) from ${descuentosExcepcionales} where ${descuentosExcepcionales.fkFacture} = ${facturas.rowid})`;
    const filas = await this.db
      .select({
        id: facturas.rowid,
        idCliente: facturas.fkSoc,
        ref: facturas.ref,
        total: sql<string | null>`cast(${facturas.totalTtc} as decimal(24,8))`,
        fecha: facturas.datef,
        fechaLimite: facturas.dateLimReglement,
        idCondicionPago: facturas.fkCondReglement,
        pagos,
        notasCredito: notas,
      })
      .from(facturas)
      .where(
        and(
          inArray(facturas.fkSoc, idsClientes),
          eq(facturas.paye, 0),
          notInArray(facturas.fkStatut, [0, 3]),
          sql`not (${facturas.fkStatut} = 2 and ${facturas.closeCode} = 'replaced')`,
        ),
      )
      .orderBy(desc(facturas.rowid));
    return filas.map((f) => ({
      ...f,
      total: f.total ?? '0',
      pagos: f.pagos ?? '0',
      notasCredito: f.notasCredito ?? '0',
    }));
  }
}
