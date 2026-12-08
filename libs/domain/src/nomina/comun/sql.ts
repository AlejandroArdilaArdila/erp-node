import { type SQL, sql } from 'drizzle-orm';

/**
 * Piezas de SQL que comparten los repositorios de nómina (solo los `*.repositorio.ts` las usan).
 */

/** Lista de ids para un `IN (…)` (la lista no debe ir vacía). */
export const listaIds = (ids: readonly number[]): SQL =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Lista de textos para un `IN (…)`. */
export const listaTextos = (valores: readonly string[]): SQL =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

/** La columna DATE / DATETIME como texto AAAA-MM-DD. */
export const diaSql = (columna: SQL): SQL => sql`DATE_FORMAT(${columna}, '%Y-%m-%d')`;
