import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyTx, participacionesSorteo } from '@erp/database';
import { asc, inArray } from 'drizzle-orm';

export interface NuevoBoleto {
  fkSorteo: number;
  fkCliente: number | null;
  fkFactura: number | null;
  refFactura: string;
  fkVendedor: number | null;
  valorCompra: number;
  numeroBoleto: number;
  codigo: string;
  codigoSeguridad: string | null;
  estado: number;
  fechaRegistro: string;
}

/** llx_pos_sorteo_participacion: boletos de los sorteos. */
@Injectable()
export class BoletosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** De esos códigos, los que ya existen (como están guardados). */
  async codigosExistentes(codigos: string[]): Promise<string[]> {
    if (codigos.length === 0) return [];
    const filas = await this.db
      .select({ codigo: participacionesSorteo.codigo })
      .from(participacionesSorteo)
      .where(inArray(participacionesSorteo.codigo, codigos))
      .orderBy(asc(participacionesSorteo.codigo));
    return filas.map((f) => f.codigo);
  }

  async crear(tx: LegacyTx, boleto: NuevoBoleto): Promise<number> {
    const [{ rowid }] = await tx.insert(participacionesSorteo).values(boleto).$returningId();
    return rowid;
  }
}
