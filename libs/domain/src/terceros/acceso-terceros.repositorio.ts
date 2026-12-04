import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

/**
 * Restricción de Dolibarr para quien no tiene `societe.client.voir`: solo ve los terceros de los
 * que es comercial (llx_societe_commerciaux). `columna`: la del id del tercero en la consulta.
 */
export function soloTercerosDelComercial(columna: string, idUsuario: number): SQL {
  if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(columna)) throw new Error('Columna inválida');
  return sql`EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc
    WHERE sc.fk_soc = ${sql.raw(columna)} AND sc.fk_user = ${idUsuario})`;
}

@Injectable()
export class AccesoTercerosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** De esos terceros, los de la empresa de los que el usuario es comercial. */
  async delComercial(
    entidad: number,
    idUsuario: number,
    ids: readonly number[],
  ): Promise<number[]> {
    if (!ids.length) return [];
    const [r] = await this.db.execute(
      sql`SELECT s.rowid FROM ${t('societe')} s
          WHERE s.rowid IN (${sql.join(
            ids.map((x) => sql`${x}`),
            sql`, `,
          )}) AND s.entity IN (0, ${entidad}) AND ${soloTercerosDelComercial('s.rowid', idUsuario)}`,
    );
    return (r as unknown as Array<{ rowid: unknown }>).map((f) => Number(f.rowid));
  }
}
