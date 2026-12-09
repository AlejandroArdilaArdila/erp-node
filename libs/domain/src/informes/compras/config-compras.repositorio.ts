import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

/** La columna casi nunca cambia (solo al instalar o actualizar Integros): se recuerda 5 min. */
const VIGENCIA_MS = 5 * 60 * 1000;

/**
 * ¿Existe llx_facture_fourn_extrafields.fk_almacen_compra? (informesColumnaExiste). Sin ella
 * (Integros anterior) el almacén de la compra sale solo de los movimientos de inventario.
 */
@Injectable()
export class ConfigComprasRepositorio {
  private cache: { hasta: number; existe: boolean } | null = null;

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async columnaAlmacenCompra(): Promise<boolean> {
    const ahora = Date.now();
    if (this.cache && this.cache.hasta > ahora) return this.cache.existe;
    const [filas] = await this.db.execute(
      sql`SELECT COUNT(*) AS n FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${`${PREFIJO_LEGADO}facture_fourn_extrafields`}
            AND COLUMN_NAME = 'fk_almacen_compra'`,
    );
    const existe = Number((filas as unknown as Array<{ n: unknown }>)[0]?.n ?? 0) > 0;
    this.cache = { hasta: ahora + VIGENCIA_MS, existe };
    return existe;
  }
}
