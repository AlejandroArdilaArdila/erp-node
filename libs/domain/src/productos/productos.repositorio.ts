import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, productos, productosExtrafields } from '@erp/database';
import { and, asc, eq, inArray, or } from 'drizzle-orm';

/** Servicio (producto tipo 1) marcado como consignación y/o retiro de corresponsal. */
export interface ServicioCorresponsal {
  id: number;
  ref: string;
  etiqueta: string;
  consignacion: number | null;
  retiro: number | null;
}

/** Acceso a llx_product. Solo lectura. */
@Injectable()
export class ProductosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** `label` de los productos con esos ids. */
  async etiquetasPorIds(ids: number[]): Promise<Array<{ id: number; etiqueta: string }>> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: productos.rowid, etiqueta: productos.label })
      .from(productos)
      .where(inArray(productos.rowid, ids));
  }

  /** Servicios (fk_product_type 1) con consignacion = 1 o retiro = 1, por label. */
  async serviciosCorresponsal(): Promise<ServicioCorresponsal[]> {
    return this.db
      .select({
        id: productos.rowid,
        ref: productos.ref,
        etiqueta: productos.label,
        consignacion: productosExtrafields.consignacion,
        retiro: productosExtrafields.retiro,
      })
      .from(productos)
      .innerJoin(productosExtrafields, eq(productosExtrafields.fkObject, productos.rowid))
      .where(
        and(
          eq(productos.fkProductType, 1),
          or(eq(productosExtrafields.consignacion, 1), eq(productosExtrafields.retiro, 1)),
        ),
      )
      .orderBy(asc(productos.label));
  }
}
