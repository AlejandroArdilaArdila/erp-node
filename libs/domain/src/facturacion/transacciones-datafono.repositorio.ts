import { Inject, Injectable } from '@nestjs/common';
import {
  facturas,
  facturasExtrafields,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  transaccionesDatafono,
} from '@erp/database';
import { and, asc, eq } from 'drizzle-orm';

export interface NuevaTransaccionDatafono {
  idLocal: number | null;
  fkFacture: number | null;
  refLocal: string;
  refFactura: string | null;
  fkSoc: number | null;
  fkCajaLocal: string | null;
  monto: string | null;
  mensaje: string;
  responseDatafono: string | null;
  fechaRegistro: string;
  aprobado: 0 | 1;
}

/** llx_facture_transacciones_datafono y la búsqueda de la factura a la que pertenece. */
@Injectable()
export class TransaccionesDatafonoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** La transacción ya registrada con ese (ref_local, id_local), si la hay. */
  async existente(
    ej: LegacyEjecutor,
    refLocal: string,
    idLocal: number,
  ): Promise<{ rowid: number; fkFacture: number | null } | null> {
    const [fila] = await ej
      .select({ rowid: transaccionesDatafono.rowid, fkFacture: transaccionesDatafono.fkFacture })
      .from(transaccionesDatafono)
      .where(
        and(
          eq(transaccionesDatafono.refLocal, refLocal),
          eq(transaccionesDatafono.idLocal, idLocal),
        ),
      )
      .orderBy(asc(transaccionesDatafono.rowid))
      .limit(1);
    return fila ?? null;
  }

  async idFacturaPorRef(ref: string): Promise<number | null> {
    const [fila] = await this.db
      .select({ id: facturas.rowid })
      .from(facturas)
      .where(eq(facturas.ref, ref))
      .limit(1);
    return fila?.id ?? null;
  }

  async idFacturaPorRefLocal(refLocal: string): Promise<number | null> {
    const [fila] = await this.db
      .select({ id: facturasExtrafields.fkObject })
      .from(facturasExtrafields)
      .where(eq(facturasExtrafields.refLocal, refLocal))
      .orderBy(asc(facturasExtrafields.rowid))
      .limit(1);
    return fila?.id ?? null;
  }

  async crear(ej: LegacyEjecutor, datos: NuevaTransaccionDatafono): Promise<number> {
    const [{ rowid }] = await ej.insert(transaccionesDatafono).values(datos).$returningId();
    return rowid;
  }
}
