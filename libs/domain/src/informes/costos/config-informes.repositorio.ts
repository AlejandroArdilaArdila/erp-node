import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

/** Tablas de extrafields cuyas columnas consultan los informes (lista fija: nunca del usuario). */
export const TABLAS_COLUMNAS = [
  'product_extrafields',
  'facture_fourn_det_extrafields',
  'product_fournisseur_price_extrafields',
  'facture_extrafields',
] as const;
export type TablaColumnas = (typeof TABLAS_COLUMNAS)[number];

/** Las columnas casi nunca cambian (solo al instalar o actualizar un módulo): se recuerdan 5 min. */
const VIGENCIA_MS = 5 * 60 * 1000;

/** Columnas existentes de las tablas de extrafields que usan los informes (informesColumnasTabla). */
@Injectable()
export class ConfigInformesRepositorio {
  private readonly cache = new Map<TablaColumnas, { hasta: number; columnas: Set<string> }>();

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async columnas(tabla: TablaColumnas): Promise<ReadonlySet<string>> {
    const ahora = Date.now();
    const guardada = this.cache.get(tabla);
    if (guardada && guardada.hasta > ahora) return guardada.columnas;
    const [filas] = await this.db.execute(
      sql`SELECT COLUMN_NAME AS columna FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ${`${PREFIJO_LEGADO}${tabla}`}`,
    );
    const columnas = new Set(
      (filas as unknown as Array<{ columna: string }>).map((f) => String(f.columna)),
    );
    this.cache.set(tabla, { hasta: ahora + VIGENCIA_MS, columnas });
    return columnas;
  }
}
