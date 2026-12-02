import { Inject, Injectable } from '@nestjs/common';
import {
  constantes,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  PREFIJO_LEGADO,
  traduccionesPropias,
} from '@erp/database';
import { and, desc, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';

/** Una fila de llx_const. */
export interface Constante {
  nombre: string;
  entidad: number;
  valor: string;
}

/** Acceso a llx_const. */
@Injectable()
export class ConstantesRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /**
   * Filas de las constantes pedidas en las entidades dadas, ordenadas por
   * entidad (y por rowid, para que el orden sea estable).
   */
  async porNombres(nombres: string[], entidades: number[]): Promise<Constante[]> {
    if (nombres.length === 0) {
      return [];
    }
    const filas = await this.db
      .select({ name: constantes.name, entity: constantes.entity, value: constantes.value })
      .from(constantes)
      .where(and(inArray(constantes.name, nombres), inArray(constantes.entity, entidades)))
      .orderBy(asc(constantes.entity), asc(constantes.rowid));
    return filas.map((f) => ({ nombre: f.name, entidad: f.entity, valor: f.value }));
  }

  /**
   * Traducciones cambiadas (llx_overwrite_trans) del idioma o sin idioma, de las entidades 0 y 1,
   * en el orden de Translate::load (lang DESC: primero las del idioma; la última asignación gana).
   */
  async traduccionesPropias(idioma: string): Promise<Array<{ clave: string; valor: string }>> {
    const filas = await this.db
      .select({ clave: traduccionesPropias.transkey, valor: traduccionesPropias.transvalue })
      .from(traduccionesPropias)
      .where(
        and(
          or(eq(traduccionesPropias.lang, idioma), isNull(traduccionesPropias.lang)),
          inArray(traduccionesPropias.entity, [0, 1]),
        ),
      )
      .orderBy(desc(traduccionesPropias.lang));
    return filas.map((f) => ({ clave: f.clave, valor: f.valor ?? '' }));
  }

  /** Constantes de una sola entidad, ordenadas por nombre (como la foto de la auditoría de integros). */
  async deEntidadPorNombre(nombres: string[], entidad: number): Promise<Constante[]> {
    if (nombres.length === 0) return [];
    const filas = await this.db
      .select({ name: constantes.name, entity: constantes.entity, value: constantes.value })
      .from(constantes)
      .where(and(inArray(constantes.name, nombres), eq(constantes.entity, entidad)))
      .orderBy(asc(constantes.name));
    return filas.map((f) => ({ nombre: f.name, entidad: f.entity, valor: f.value }));
  }

  /**
   * dolibarr_set_const (admin.lib.php): borra la constante de esa entidad y, si el valor no es
   * vacío, la vuelve a crear (type 'chaine', visible 0, sin nota). El valor ya llega cifrado si
   * corresponde.
   */
  async guardar(
    tx: LegacyEjecutor,
    c: { nombre: string; valor: string; entidad: number; nota?: string },
  ): Promise<void> {
    const tabla = sql.raw(`${PREFIJO_LEGADO}const`);
    await tx.execute(sql`DELETE FROM ${tabla} WHERE name = ${c.nombre} AND entity = ${c.entidad}`);
    if (c.valor !== '') {
      await tx.execute(sql`
        INSERT INTO ${tabla} (name, value, type, visible, note, entity)
        VALUES (${c.nombre}, ${c.valor}, 'chaine', 0, ${c.nota ?? ''}, ${c.entidad})`);
    }
  }
}
