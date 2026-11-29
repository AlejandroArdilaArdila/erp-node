import { Inject, Injectable } from '@nestjs/common';
import {
  cuentasBancarias,
  facturas,
  facturasExtrafields,
  LEGACY_DB,
  type LegacyDb,
} from '@erp/database';
import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';

/** Factura del POS con sus campos extra. */
export interface FacturaPos {
  id: number;
  ref: string;
  tipo: number;
  /** total_ttc como decimal exacto en texto. */
  total: string;
  /** date_valid ('Y-m-d') o null. */
  fechaValidacion: string | null;
  metodoPago: string | null;
  regreso: number | null;
  tipoFac: string | null;
}

export interface FiltroFacturasPos {
  /** Apertura de caja en la que se vendió (facture_extrafields.fk_apertura). */
  idApertura: number;
  tipos?: number[];
  estados?: number[];
}

/** Cuenta bancaria (método de pago del POS). */
export interface CuentaBancaria {
  id: number;
  nombre: string;
}

/** Lectura de llx_facture (+ extrafields) y llx_bank_account. */
@Injectable()
export class FacturasPosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** ref y fk_soc de la factura, o null. */
  async refYCliente(id: number): Promise<{ ref: string; idCliente: number | null } | null> {
    const [fila] = await this.db
      .select({ ref: facturas.ref, idCliente: facturas.fkSoc })
      .from(facturas)
      .where(eq(facturas.rowid, id))
      .limit(1);
    return fila ?? null;
  }

  /** Facturas de la apertura de caja, por date_valid y rowid. */
  async deApertura(filtro: FiltroFacturasPos): Promise<FacturaPos[]> {
    const condiciones: SQL[] = [eq(facturasExtrafields.fkApertura, filtro.idApertura)];
    if (filtro.tipos) condiciones.push(inArray(facturas.type, filtro.tipos));
    if (filtro.estados) condiciones.push(inArray(facturas.fkStatut, filtro.estados));

    const filas = await this.db
      .select({
        id: facturas.rowid,
        ref: facturas.ref,
        tipo: facturas.type,
        total: sql<string | null>`cast(${facturas.totalTtc} as decimal(24,8))`,
        fechaValidacion: facturas.dateValid,
        metodoPago: facturasExtrafields.metodoPago,
        regreso: facturasExtrafields.regreso,
        tipoFac: facturasExtrafields.tipoFac,
      })
      .from(facturas)
      .innerJoin(facturasExtrafields, eq(facturasExtrafields.fkObject, facturas.rowid))
      .where(and(...condiciones))
      .orderBy(asc(facturas.dateValid), asc(facturas.rowid));
    // total_ttc NULL cuenta como 0, como (float) null en PHP.
    return filas.map((f) => ({ ...f, total: f.total ?? '0' }));
  }

  /** Cuentas bancarias abiertas (clos = 0). */
  async cuentasAbiertas(): Promise<CuentaBancaria[]> {
    return this.db
      .select({ id: cuentasBancarias.rowid, nombre: cuentasBancarias.label })
      .from(cuentasBancarias)
      .where(eq(cuentasBancarias.clos, 0));
  }

  /** Todas las cuentas bancarias: primero la de ref 'LIQ' (caja), luego por ref. */
  async todasLasCuentas(): Promise<CuentaBancaria[]> {
    return this.db
      .select({ id: cuentasBancarias.rowid, nombre: cuentasBancarias.label })
      .from(cuentasBancarias)
      .orderBy(desc(sql`(${cuentasBancarias.ref} = 'LIQ')`), asc(cuentasBancarias.ref));
  }
}
