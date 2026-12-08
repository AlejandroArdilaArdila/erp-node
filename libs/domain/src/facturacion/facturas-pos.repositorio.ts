import { Inject, Injectable } from '@nestjs/common';
import {
  cuentasBancarias,
  facturas,
  facturasExtrafields,
  LEGACY_DB,
  type LegacyDb,
  PREFIJO_LEGADO,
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

/** Factura de una apertura para la lista de aperturas y cierres. */
export interface FacturaDeApertura {
  idApertura: number;
  tipo: number;
  /** total_ttc como decimal exacto en texto. */
  total: string;
  metodoPago: string | null;
  /** Tiene el evento AC_MP_EDIT (medio de pago editado después de la venta). */
  medioEditado: boolean;
}

/** Factura de una apertura sincronizada después de una fecha (extrafield fechas). */
export interface FacturaSincronizada {
  id: number;
  ref: string;
  tipo: number;
  tipoFac: string | null;
  datec: string | null;
  /** facture_extrafields.fechas tal como está (la llena MySQL con CURRENT_TIMESTAMP). */
  fechas: string;
  /** total_ttc como decimal exacto en texto. */
  total: string;
  estado: number;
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

  /**
   * Facturas validadas o pagadas (estándar y notas crédito) de las aperturas, con la marca de
   * medio de pago editado (integros_mp_sql_editado).
   */
  async deAperturas(ids: number[]): Promise<FacturaDeApertura[]> {
    if (ids.length === 0) return [];
    const [filas] = await this.db.execute(sql`
      SELECT fe.fk_apertura AS idApertura, f.type AS tipo,
             CAST(COALESCE(f.total_ttc, 0) AS DECIMAL(24,8)) AS total,
             CAST(fe.metodoPago AS CHAR) AS metodoPago,
             EXISTS (SELECT 1 FROM ${sql.raw(`${PREFIJO_LEGADO}actioncomm`)} ac
                      WHERE ac.fk_element = f.rowid AND ac.elementtype = 'invoice'
                        AND ac.code = 'AC_MP_EDIT') AS medioEditado
        FROM ${sql.raw(`${PREFIJO_LEGADO}facture`)} f
        JOIN ${sql.raw(`${PREFIJO_LEGADO}facture_extrafields`)} fe ON fe.fk_object = f.rowid
       WHERE fe.fk_apertura IN (${sql.join(
         ids.map((id) => sql`${id}`),
         sql`, `,
       )})
         AND f.type IN (0, 2) AND f.fk_statut IN (1, 2)
       ORDER BY f.rowid`);
    return (filas as unknown as Array<Record<string, unknown>>).map((o) => ({
      idApertura: Number(o.idApertura),
      tipo: Number(o.tipo),
      total: String(o.total as string | number),
      metodoPago: (o.metodoPago as string | null) ?? null,
      medioEditado: Number(o.medioEditado) === 1,
    }));
  }

  /**
   * Facturas y notas de la apertura cuya marca `fechas` es posterior a `desde` (en la misma hora
   * que la columna), por fechas y rowid.
   */
  async sincronizadasDespuesDe(idApertura: number, desde: string): Promise<FacturaSincronizada[]> {
    const [filas] = await this.db.execute(sql`
      SELECT f.rowid, f.ref, f.type, f.datec, CAST(COALESCE(f.total_ttc, 0) AS DECIMAL(24,8)) AS total,
             f.fk_statut, fe.fechas, fe.tipo_fac
        FROM ${sql.raw(`${PREFIJO_LEGADO}facture`)} f
        JOIN ${sql.raw(`${PREFIJO_LEGADO}facture_extrafields`)} fe ON fe.fk_object = f.rowid
       WHERE fe.fk_apertura = ${idApertura} AND fe.fechas > ${desde}
       ORDER BY fe.fechas ASC, f.rowid ASC`);
    const txt = (v: unknown) =>
      v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;
    return (filas as unknown as Array<Record<string, unknown>>).map((o) => ({
      id: Number(o.rowid),
      ref: txt(o.ref) ?? '',
      tipo: Number(o.type ?? 0),
      tipoFac: txt(o.tipo_fac),
      datec: txt(o.datec)?.slice(0, 19) ?? null,
      fechas: (txt(o.fechas) ?? '').slice(0, 19),
      total: txt(o.total) ?? '0',
      estado: Number(o.fk_statut ?? 0),
    }));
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
