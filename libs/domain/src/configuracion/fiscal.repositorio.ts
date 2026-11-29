import { Inject, Injectable } from '@nestjs/common';
import { actividadesIca, LEGACY_DB, type LegacyDb, uvt } from '@erp/database';
import { asc, eq } from 'drizzle-orm';

/** Diccionarios fiscales: actividades del ICA y valor de la UVT. Solo lectura. */
@Injectable()
export class FiscalRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Valor de la UVT del año (la primera fila), o null. */
  async valorUvt(anio: number): Promise<number | null> {
    const [fila] = await this.db
      .select({ valor: uvt.valor })
      .from(uvt)
      .where(eq(uvt.anio, anio))
      .orderBy(asc(uvt.rowid))
      .limit(1);
    return fila?.valor ?? null;
  }

  actividadesIcaActivas() {
    return this.db
      .select({
        agrupacion: actividadesIca.agrupacion,
        tarifa: actividadesIca.tarifa,
        baseUvt: actividadesIca.baseImponible,
      })
      .from(actividadesIca)
      .where(eq(actividadesIca.active, 1))
      .orderBy(asc(actividadesIca.agrupacion), asc(actividadesIca.rowid));
  }
}
