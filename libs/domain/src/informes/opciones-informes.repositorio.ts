import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { OpcionSelector } from './rentabilidad/selectores-rentabilidad.repositorio.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Listas de los parámetros de los informes de la aplicación web que no tienen selector propio en
 * su API: usuarios (vendedor que validó, usuario del movimiento), categorías de producto y de
 * proveedor y centros de costo. Solo lectura.
 */
@Injectable()
export class OpcionesInformesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Usuarios de la entidad (o de todas, los de entidad 0), activos primero. Los inactivos se
   * listan marcados: sus ventas siguen en los informes.
   */
  async usuarios(entity: number): Promise<OpcionSelector[]> {
    const filas = await this.filas(
      sql`SELECT rowid AS id, login, firstname, lastname, statut FROM ${t('user')}
          WHERE entity IN (0, ${entity})
          ORDER BY statut DESC, login ASC, rowid ASC`,
    );
    return filas.map((f) => {
      const nombre = [texto(f.firstname), texto(f.lastname)].filter(Boolean).join(' ');
      const login = texto(f.login);
      const base = nombre && nombre !== login ? `${nombre} (${login})` : login || nombre;
      return { id: Number(f.id), texto: Number(f.statut) === 1 ? base : `${base} — inactivo` };
    });
  }

  /** Categorías de un tipo (0 producto, 1 proveedor) de la entidad o compartidas, por nombre. */
  async categorias(entity: number, tipo: 0 | 1): Promise<OpcionSelector[]> {
    const filas = await this.filas(
      sql`SELECT rowid AS id, label AS texto FROM ${t('categorie')}
          WHERE type = ${tipo} AND entity IN (0, ${entity}) AND label IS NOT NULL AND label <> ''
          ORDER BY label ASC, rowid ASC`,
    );
    return filas.map((f) => ({ id: Number(f.id), texto: texto(f.texto) }));
  }

  /** Centros de costo (llx_integros_centros_costos), por título. */
  async centrosCosto(): Promise<OpcionSelector[]> {
    const filas = await this.filas(
      sql`SELECT rowid AS id, titulo AS texto FROM ${t('integros_centros_costos')}
          ORDER BY titulo ASC, rowid ASC`,
    );
    return filas.map((f) => ({ id: Number(f.id), texto: texto(f.texto) }));
  }
}
