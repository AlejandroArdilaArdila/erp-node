import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, productos } from '@erp/database';
import { inArray } from 'drizzle-orm';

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
}
