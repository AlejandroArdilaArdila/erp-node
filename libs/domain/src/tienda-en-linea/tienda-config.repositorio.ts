import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

/** Lecturas de la configuración de la tienda en línea (admin/setup.php de integrosecommerce). */
@Injectable()
export class TiendaConfigRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Productos que ya existen en la tienda (store_id): el prefijo del externalId ya está en uso. */
  async productosEnTienda(): Promise<number> {
    const [r] = await this.db.execute(
      sql`SELECT COUNT(*) AS n FROM ${sql.raw(`${PREFIJO_LEGADO}integrosecommerce_product`)}
          WHERE store_id IS NOT NULL`,
    );
    return Number((r as unknown as Array<{ n: unknown }>)[0]?.n ?? 0);
  }
}
