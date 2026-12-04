import { Inject, Injectable } from '@nestjs/common';
import { almacenes, LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { eq, inArray, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

export interface Almacen {
  id: number;
  nombre: string;
  /** 0 si no tiene padre (fk_parent NULL o 0): es una sucursal. */
  idPadre: number;
}

/** Acceso a llx_entrepot. Solo lectura. */
@Injectable()
export class AlmacenesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** Almacenes abiertos (statut = 1) de todas las entidades, ordenados por ref. */
  async abiertos(): Promise<Almacen[]> {
    const filas = await this.db
      .select({ rowid: almacenes.rowid, ref: almacenes.ref, fkParent: almacenes.fkParent })
      .from(almacenes)
      .where(eq(almacenes.statut, 1))
      .orderBy(almacenes.ref);
    // (int) de PHP: NULL → 0.
    return filas.map((f) => ({ id: f.rowid, nombre: f.ref, idPadre: f.fkParent ?? 0 }));
  }

  /** ref de los almacenes con esos ids (de cualquier estado y entidad). */
  async refsPorIds(ids: number[]): Promise<Array<{ id: number; ref: string }>> {
    if (ids.length === 0) return [];
    return this.db
      .select({ id: almacenes.rowid, ref: almacenes.ref })
      .from(almacenes)
      .where(inArray(almacenes.rowid, ids));
  }

  /** Todos los almacenes con su padre (de cualquier estado), ordenados por ref. */
  async todos(): Promise<Almacen[]> {
    const filas = await this.db
      .select({ rowid: almacenes.rowid, ref: almacenes.ref, fkParent: almacenes.fkParent })
      .from(almacenes)
      .orderBy(almacenes.ref);
    return filas.map((f) => ({ id: f.rowid, nombre: f.ref, idPadre: f.fkParent ?? 0 }));
  }

  /** Todos los almacenes con su estado (abierto: statut = 1), ordenados por ref. */
  async todosConEstado(): Promise<Array<Almacen & { abierto: boolean }>> {
    const filas = await this.db
      .select({
        rowid: almacenes.rowid,
        ref: almacenes.ref,
        fkParent: almacenes.fkParent,
        statut: almacenes.statut,
      })
      .from(almacenes)
      .orderBy(almacenes.ref);
    return filas.map((f) => ({
      id: f.rowid,
      nombre: f.ref,
      idPadre: f.fkParent ?? 0,
      abierto: f.statut === 1,
    }));
  }

  /**
   * Almacén asignado al usuario (integrosGetAlmacenUsuario): el primero de
   * llx_integros_user_almacen y, si no tiene, el fk_warehouse del usuario. 0 si ninguno.
   */
  async asignadoA(idUsuario: number): Promise<number> {
    const [r] = (await this.db.execute(
      sql`SELECT COALESCE(
            (SELECT fk_entrepot FROM ${t('integros_user_almacen')} WHERE fk_user = ${idUsuario}
             ORDER BY rowid LIMIT 1),
            (SELECT fk_warehouse FROM ${t('user')} WHERE rowid = ${idUsuario}), 0) AS id`,
    )) as unknown as [Array<{ id: unknown }>];
    return Number(r[0]?.id ?? 0) || 0;
  }
}
