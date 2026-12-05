import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';
import { TABLAS_PROPIAS } from './administracion-usuarios.repositorio.js';

/**
 * Columnas que apuntan a un usuario, en todo el esquema: `fk_user*` y los nombres que usan los
 * módulos propios (fk_author, user_author, fk_usuario, id_usuario, usuario_id, user_id) y Sanctum
 * (tokenable_id). Se leen de information_schema: un módulo nuevo queda cubierto sin tocar código.
 */
const NOMBRES_EXTRA = [
  'fk_author',
  'user_author',
  'fk_usuario',
  'id_usuario',
  'usuario_id',
  'user_id',
];

/** Tiempo máximo por consulta: en tablas grandes sin índice no puede trabar la base. */
const MS_POR_CONSULTA = 5000;
/** Consultas a la vez. */
const EN_PARALELO = 6;
/** La lista de columnas cambia poco: se recalcula cada 10 minutos. */
const VIGENCIA_MS = 10 * 60_000;

export interface ResultadoReferencias {
  /** Tablas (sin prefijo) donde hay al menos un registro del usuario. */
  tablas: string[];
  /** Tablas que no se alcanzaron a revisar (tiempo límite u otro error). */
  sinRevisar: string[];
}

@Injectable()
export class ReferenciasUsuarioRepositorio {
  private cache: { hasta: number; columnas: Map<string, string[]> } | null = null;

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** tabla (sin prefijo) → columnas que apuntan a un usuario. Sin las tablas propias. */
  async columnas(): Promise<Map<string, string[]>> {
    if (this.cache && this.cache.hasta > Date.now()) return this.cache.columnas;
    const [filas] = await this.db.execute(sql`
      SELECT table_name AS tabla, column_name AS columna
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name LIKE ${`${PREFIJO_LEGADO.replace(/_/g, '\\_')}%`}
        AND data_type IN ('int', 'bigint', 'smallint', 'mediumint')
        AND (column_name LIKE 'fk\\_user%' OR column_name IN ('tokenable_id', ${sql.join(
          NOMBRES_EXTRA.map((c) => sql`${c}`),
          sql`, `,
        )}))
      ORDER BY table_name, column_name`);
    const columnas = new Map<string, string[]>();
    for (const f of filas as unknown as Array<{ tabla: string; columna: string }>) {
      const tabla = f.tabla.slice(PREFIJO_LEGADO.length);
      if (tabla in TABLAS_PROPIAS) continue;
      // Sanctum: las sesiones (personal_access_tokens) se borran con el usuario.
      if (tabla === 'personal_access_tokens') continue;
      columnas.set(tabla, [...(columnas.get(tabla) ?? []), f.columna]);
    }
    this.cache = { hasta: Date.now() + VIGENCIA_MS, columnas };
    return columnas;
  }

  /**
   * Tablas con algún registro que apunte al usuario (una consulta EXISTS por tabla, con tiempo
   * límite). En llx_user no cuenta su propia fila (fk_user_modif puede ser él mismo).
   */
  async registrosDe(id: number): Promise<ResultadoReferencias> {
    const pendientes = [...(await this.columnas()).entries()];
    const tablas: string[] = [];
    const sinRevisar: string[] = [];
    const revisar = async ([tabla, cols]: [string, string[]]) => {
      const condicion = sql.join(
        cols.map((c) => sql`${sql.raw(`\`${c}\``)} = ${id}`),
        sql` OR `,
      );
      const propia = tabla === 'user' ? sql` AND rowid <> ${id}` : sql``;
      try {
        const [r] = await this.db.execute(sql`
          SELECT /*+ MAX_EXECUTION_TIME(${sql.raw(String(MS_POR_CONSULTA))}) */
            EXISTS(SELECT 1 FROM ${sql.raw(`\`${PREFIJO_LEGADO}${tabla}\``)}
                   WHERE (${condicion})${propia}) AS hay`);
        if (Number((r as unknown as Array<{ hay: unknown }>)[0]?.hay) === 1) tablas.push(tabla);
      } catch {
        sinRevisar.push(tabla);
      }
    };
    const trabajadores = Array.from({ length: EN_PARALELO }, async () => {
      for (let p = pendientes.shift(); p; p = pendientes.shift()) await revisar(p);
    });
    await Promise.all(trabajadores);
    return { tablas: tablas.sort(), sinRevisar: sinRevisar.sort() };
  }
}
