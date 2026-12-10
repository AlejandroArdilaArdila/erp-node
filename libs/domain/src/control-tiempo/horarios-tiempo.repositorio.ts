import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;

export interface JornadaEmpleadoFila {
  id: number;
  nombre: string;
  login: string;
  rotativo: boolean;
  /** Jornada activa con perfil de horario o con franjas propias. */
  configurada: boolean;
  perfil: string | null;
  franjas: number;
}

/** Jornada de nómina de cada usuario activo (solo lectura). */
@Injectable()
export class HorariosTiempoRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Una fila por usuario activo. De sus jornadas vale la activa (la de menor id, como
   * getHorasSemanaEsperadas); el nombre del perfil, solo si integrosac está instalado.
   */
  async jornadas(entity: number, conPerfiles: boolean): Promise<JornadaEmpleadoFila[]> {
    const perfil = conPerfiles
      ? sql`(SELECT p.label FROM ${t('iac_schedule_profile')} p WHERE p.rowid = j.fk_iac_profile)`
      : sql`NULL`;
    const r = await this.filas(
      sql`SELECT u.rowid, TRIM(CONCAT_WS(' ', u.firstname, u.lastname)) AS nombre, u.login,
                 ue.es_rotativo, j.rowid AS jornada, j.fk_iac_profile, ${perfil} AS perfil,
                 (SELECT COUNT(*) FROM ${t('nomina_jornada_segmento')} s
                   WHERE s.fk_jornada = j.rowid) AS franjas
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('nomina_jornada')} j ON j.rowid = (
            SELECT MIN(j2.rowid) FROM ${t('nomina_jornada')} j2
             WHERE j2.fk_user = u.rowid AND j2.active = 1)
          WHERE u.statut = 1 AND u.entity IN (0, ${entity})
          ORDER BY u.lastname, u.firstname, u.rowid`,
    );
    return r.map((f) => {
      const conPerfil = f.fk_iac_profile !== null && f.fk_iac_profile !== undefined;
      const franjas = n(f.franjas);
      return {
        id: n(f.rowid),
        nombre: texto(f.nombre) ?? '',
        login: texto(f.login) ?? '',
        rotativo: n(f.es_rotativo) !== 0,
        configurada: f.jornada !== null && f.jornada !== undefined && (conPerfil || franjas > 0),
        perfil: conPerfil ? (texto(f.perfil) ?? `Perfil #${n(f.fk_iac_profile)}`) : null,
        franjas,
      };
    });
  }
}
