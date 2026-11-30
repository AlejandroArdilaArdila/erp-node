import { Inject, Injectable } from '@nestjs/common';
import { constantes, LEGACY_DB, type LegacyDb, traduccionesPropias } from '@erp/database';
import { and, desc, asc, eq, inArray, isNull, or } from 'drizzle-orm';

/** Una fila de llx_const. */
export interface Constante {
  nombre: string;
  entidad: number;
  valor: string;
}

/** Acceso a llx_const. Solo lectura. */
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
}
