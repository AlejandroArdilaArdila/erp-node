import { Inject, Injectable } from '@nestjs/common';
import {
  cuentasBancarias,
  facturas,
  facturasExtrafields,
  LEGACY_DB,
  type LegacyDb,
} from '@erp/database';
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';

/** Factura de una terminal POS con sus campos extra. */
export interface FacturaPos {
  id: number;
  tipo: number;
  /** total_ttc como decimal exacto en texto. */
  total: string;
  metodoPago: string | null;
  regreso: number | null;
  tipoFac: string | null;
}

export interface FiltroFacturasPos {
  terminal: number;
  dia: string;
  tipos?: number[];
  estados?: number[];
}

/** Lectura de llx_facture (+ extrafields) y llx_bank_account. */
@Injectable()
export class FacturasPosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * Facturas de la terminal con `datef = dia`. `pos_source` se compara como
   * texto (es VARCHAR): así MySQL puede usar un índice.
   */
  async deTerminalEnDia(filtro: FiltroFacturasPos): Promise<FacturaPos[]> {
    const condiciones: SQL[] = [
      eq(facturas.posSource, String(filtro.terminal)),
      eq(facturas.datef, filtro.dia),
    ];
    if (filtro.tipos) condiciones.push(inArray(facturas.type, filtro.tipos));
    if (filtro.estados) condiciones.push(inArray(facturas.fkStatut, filtro.estados));

    const filas = await this.db
      .select({
        id: facturas.rowid,
        tipo: facturas.type,
        total: sql<string | null>`cast(${facturas.totalTtc} as decimal(24,8))`,
        metodoPago: facturasExtrafields.metodoPago,
        regreso: facturasExtrafields.regreso,
        tipoFac: facturasExtrafields.tipoFac,
      })
      .from(facturas)
      .leftJoin(facturasExtrafields, eq(facturasExtrafields.fkObject, facturas.rowid))
      .where(and(...condiciones))
      .orderBy(facturas.rowid);
    // total_ttc NULL cuenta como 0, como (float) null en PHP.
    return filas.map((f) => ({ ...f, total: f.total ?? '0' }));
  }

  /** Cuentas bancarias abiertas (clos = 0): id y nombre. */
  async cuentasAbiertas(): Promise<Array<{ id: number; nombre: string }>> {
    return this.db
      .select({ id: cuentasBancarias.rowid, nombre: cuentasBancarias.label })
      .from(cuentasBancarias)
      .where(eq(cuentasBancarias.clos, 0));
  }
}
