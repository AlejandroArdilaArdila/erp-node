import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const tabla = sql.raw(`${PREFIJO_LEGADO}user_param`);

/**
 * Preferencias por usuario en `llx_user_param` (la tabla que Dolibarr usa para lo mismo; clave
 * única fk_user + param + entity). Cada escritura es una sola sentencia: no hace falta transacción.
 * Requiere sql/2026-12-01_preferencias-usuario-permisos.sql (INSERT/UPDATE/DELETE para erp_node).
 */
@Injectable()
export class PreferenciasUsuarioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  async leer(idUsuario: number, entity: number, param: string): Promise<string | null> {
    const [filas] = await this.db.execute(sql`
      SELECT value FROM ${tabla} WHERE fk_user = ${idUsuario} AND entity = ${entity} AND param = ${param}
      LIMIT 1`);
    const fila = (filas as unknown as Array<{ value: unknown }>)[0];
    return typeof fila?.value === 'string' ? fila.value : null;
  }

  async guardar(idUsuario: number, entity: number, param: string, valor: string): Promise<void> {
    await this.db.execute(sql`
      INSERT INTO ${tabla} (fk_user, entity, param, value)
      VALUES (${idUsuario}, ${entity}, ${param}, ${valor})
      ON DUPLICATE KEY UPDATE value = VALUES(value)`);
  }

  async borrar(idUsuario: number, entity: number, param: string): Promise<void> {
    await this.db.execute(sql`
      DELETE FROM ${tabla} WHERE fk_user = ${idUsuario} AND entity = ${entity} AND param = ${param}`);
  }
}
