import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, literalLike, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;

export interface OpcionSelector {
  id: number;
  texto: string;
}

const aOpcion = (f: Fila): OpcionSelector => ({
  id: Number(f.id),
  texto: typeof f.texto === 'string' ? f.texto : '',
});
const contiene = (q: string) => `%${literalLike(q)}%`;

/**
 * Listas de los filtros del encabezado de Utilidad real y Margen por producto (getTerceros,
 * getProductos, getCategorias de sus APIs): 50 resultados como máximo.
 */
@Injectable()
export class SelectoresRentabilidadRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Clientes (client 1 o 3) con alguna factura. Corrige Dolibarr: la búsqueda iba pegada al SQL
   * con `%`/`_` como comodines, y en Margen por producto dejaba fuera a los "cliente y prospecto"
   * (client = 3), que Utilidad real sí listaba.
   */
  async terceros(entity: number, q: string): Promise<OpcionSelector[]> {
    const filas = await this.filas(
      sql`SELECT s.rowid AS id, s.nom AS texto FROM ${t('societe')} s
          WHERE s.client IN (1, 3) AND s.entity = ${entity}
            AND EXISTS (SELECT 1 FROM ${t('facture')} f WHERE f.fk_soc = s.rowid)
            ${q ? sql`AND s.nom LIKE ${contiene(q)}` : sql``}
          ORDER BY s.nom ASC, s.rowid ASC LIMIT 50`,
    );
    return filas.map(aOpcion);
  }

  /** Productos y servicios por ref. o nombre ("ref - nombre"). */
  async productos(entity: number, q: string): Promise<OpcionSelector[]> {
    const filas = await this.filas(
      sql`SELECT rowid AS id, CONCAT(ref, ' - ', label) AS texto FROM ${t('product')}
          WHERE entity = ${entity}
            ${q ? sql`AND (ref LIKE ${contiene(q)} OR label LIKE ${contiene(q)})` : sql``}
          ORDER BY label ASC, rowid ASC LIMIT 50`,
    );
    return filas.map(aOpcion);
  }

  /**
   * Categorías de producto (50 por nombre) más, siempre, las subcategorías de la categoría raíz
   * "PROVEEDORES" (o "PROVEEDOR"), en orden natural sin distinguir mayúsculas.
   */
  async categorias(entity: number, q: string): Promise<OpcionSelector[]> {
    const [primeras, proveedores] = await Promise.all([
      this.filas(
        sql`SELECT rowid AS id, label AS texto FROM ${t('categorie')}
            WHERE type = 0 AND entity = ${entity}
              ${q ? sql`AND label LIKE ${contiene(q)}` : sql``}
            ORDER BY label ASC, rowid ASC LIMIT 50`,
      ),
      this.filas(
        sql`SELECT c.rowid AS id, c.label AS texto FROM ${t('categorie')} c
            INNER JOIN ${t('categorie')} cprov ON cprov.rowid = c.fk_parent
            WHERE c.type = 0 AND c.entity = ${entity}
              AND cprov.type = 0 AND COALESCE(cprov.fk_parent, 0) = 0
              AND UPPER(TRIM(cprov.label)) IN ('PROVEEDORES', 'PROVEEDOR')
              ${q ? sql`AND c.label LIKE ${contiene(q)}` : sql``}`,
      ),
    ]);
    const porId = new Map<number, OpcionSelector>();
    for (const f of [...primeras, ...proveedores]) porId.set(Number(f.id), aOpcion(f));
    const orden = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
    return [...porId.values()].sort((a, b) => orden.compare(a.texto, b.texto));
  }
}
