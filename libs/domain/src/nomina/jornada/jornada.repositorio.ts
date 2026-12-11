import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { entero, texto } from '../comun/valores.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

export interface JornadaFila {
  id: number;
  idUsuario: number;
  idPerfilHorario: number | null;
  perfilHorario: string | null;
  activa: boolean;
}

export interface Franja {
  id: number;
  dia: number;
  inicio: string;
  fin: string;
}

export interface PerfilHorario {
  id: number;
  label: string;
}

/** semana_habil y dia_descanso del usuario (llx_user_extrafields); null si no tiene la fila. */
export interface SemanaUsuario {
  semanaHabil: number | null;
  diaDescanso: number | null;
}

/** HH:MM de una columna TIME. */
const hhmm = (v: unknown) => (texto(v) ?? '').slice(0, 5);

/**
 * Jornada horaria de nómina (custom/nomina/class/nomina_jornada.class.php): llx_nomina_jornada (una
 * por usuario, UNIQUE fk_user) y sus franjas propias en llx_nomina_jornada_segmento, o un perfil de
 * horario de integrosac (llx_iac_schedule_profile/segment, solo lectura; esas tablas existen solo si
 * integrosac está instalado).
 */
@Injectable()
export class JornadaRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async afectadas(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** ¿Están las tablas de perfiles de horario de integrosac? */
  async hayPerfilesHorario(ej: LegacyEjecutor): Promise<boolean> {
    const tablas = ['iac_schedule_profile', 'iac_schedule_segment'];
    return (await this.base.tablasExistentes(tablas, ej)).size === tablas.length;
  }

  /** Jornadas de nómina que usan ese perfil de horario (0 si la tabla no existe). */
  async usosPerfilHorario(idPerfil: number): Promise<number> {
    if (!(await this.base.tablaExiste('nomina_jornada', this.db))) return 0;
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS n FROM ${t('nomina_jornada')} WHERE fk_iac_profile = ${idPerfil}`,
    );
    return Number(f?.n ?? 0);
  }

  async jornada(
    ej: LegacyEjecutor,
    idUsuario: number,
    conPerfiles: boolean,
  ): Promise<JornadaFila | null> {
    const [f] = await this.filas(
      ej,
      conPerfiles
        ? sql`SELECT j.rowid, j.fk_user, j.fk_iac_profile, j.active, p.label AS profile_label
              FROM ${t('nomina_jornada')} j
              LEFT JOIN ${t('iac_schedule_profile')} p ON p.rowid = j.fk_iac_profile
              WHERE j.fk_user = ${idUsuario} LIMIT 1`
        : sql`SELECT j.rowid, j.fk_user, j.fk_iac_profile, j.active, NULL AS profile_label
              FROM ${t('nomina_jornada')} j WHERE j.fk_user = ${idUsuario} LIMIT 1`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      idPerfilHorario: entero(f.fk_iac_profile) || null,
      perfilHorario: texto(f.profile_label),
      activa: entero(f.active) !== 0,
    };
  }

  /** Franjas propias de la jornada, por día y hora de inicio. */
  async franjas(ej: LegacyEjecutor, idJornada: number): Promise<Franja[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, day_of_week, time_start, time_end FROM ${t('nomina_jornada_segmento')}
          WHERE fk_jornada = ${idJornada} ORDER BY day_of_week, time_start`,
    );
    return r.map(aFranja);
  }

  /** Franjas del perfil de horario en los días dados. */
  async franjasPerfil(ej: LegacyEjecutor, idPerfil: number, dias: number[]): Promise<Franja[]> {
    if (dias.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT rowid, day_of_week, time_start, time_end FROM ${t('iac_schedule_segment')}
          WHERE fk_profile = ${idPerfil} AND day_of_week IN (${sql.join(
            dias.map((d) => sql`${d}`),
            sql`, `,
          )})
          ORDER BY day_of_week, time_start`,
    );
    return r.map(aFranja);
  }

  /** Días de la semana que tienen franjas en el perfil de horario. */
  async diasPerfil(ej: LegacyEjecutor, idPerfil: number): Promise<number[]> {
    const r = await this.filas(
      ej,
      sql`SELECT DISTINCT day_of_week FROM ${t('iac_schedule_segment')}
          WHERE fk_profile = ${idPerfil}`,
    );
    return r.map((f) => entero(f.day_of_week));
  }

  async perfilesHorario(ej: LegacyEjecutor): Promise<PerfilHorario[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, label FROM ${t('iac_schedule_profile')} ORDER BY label`,
    );
    return r.map((f) => ({ id: entero(f.rowid), label: texto(f.label) ?? '' }));
  }

  async existePerfilHorario(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('iac_schedule_profile')} WHERE rowid = ${id}`,
    );
    return r.length > 0;
  }

  async semana(ej: LegacyEjecutor, idUsuario: number): Promise<SemanaUsuario | null> {
    const j = (await this.base.jornadas([idUsuario], ej)).get(idUsuario);
    return j ? { semanaHabil: j.semanaHabil, diaDescanso: j.diaDescanso } : null;
  }

  /** El usuario de la entidad (o de todas, entity 0). Con `bloquear`, FOR UPDATE. */
  async existeUsuario(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    bloquear = false,
  ): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} AND entity IN (0, ${entidad})
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return r.length > 0;
  }

  /**
   * Crea la jornada (activa, sin perfil) si no existe; devuelve su id. Busca primero: INSERT IGNORE
   * (u ON DUPLICATE KEY) gasta un número del autoincremento aunque la fila ya exista, y los ids
   * saltaban en cada franja. Se llama con el usuario bloqueado (FOR UPDATE), sin carrera.
   */
  async asegurarJornada(tx: LegacyEjecutor, idUsuario: number): Promise<number> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('nomina_jornada')} WHERE fk_user = ${idUsuario}`,
    );
    if (f) return entero(f.rowid);
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('nomina_jornada')} (fk_user, fk_iac_profile, active)
          VALUES (${idUsuario}, NULL, 1)`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  /** Si la jornada usaba un perfil, pasa a franjas propias (y queda activa). */
  async quitarPerfilSiTiene(tx: LegacyEjecutor, idJornada: number): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_jornada')} SET fk_iac_profile = NULL, active = 1
          WHERE rowid = ${idJornada} AND fk_iac_profile IS NOT NULL`,
    );
  }

  async agregarFranja(
    tx: LegacyEjecutor,
    idJornada: number,
    f: Omit<Franja, 'id'>,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('nomina_jornada_segmento')} (fk_jornada, day_of_week, time_start, time_end)
          VALUES (${idJornada}, ${f.dia}, ${f.inicio}, ${f.fin})`,
    );
    return Number((r as unknown as { insertId: number }).insertId);
  }

  /** Cambia una franja del usuario; 0 si la franja no es de él. */
  async modificarFranja(tx: LegacyEjecutor, idUsuario: number, f: Franja): Promise<number> {
    return this.afectadas(
      tx,
      sql`UPDATE ${t('nomina_jornada_segmento')} s
          INNER JOIN ${t('nomina_jornada')} j ON j.rowid = s.fk_jornada AND j.fk_user = ${idUsuario}
          SET s.day_of_week = ${f.dia}, s.time_start = ${f.inicio}, s.time_end = ${f.fin}
          WHERE s.rowid = ${f.id}`,
    );
  }

  /** ¿La franja es del usuario? */
  async esFranjaDe(tx: LegacyEjecutor, idUsuario: number, idFranja: number): Promise<boolean> {
    const r = await this.filas(
      tx,
      sql`SELECT s.rowid FROM ${t('nomina_jornada_segmento')} s
          INNER JOIN ${t('nomina_jornada')} j ON j.rowid = s.fk_jornada AND j.fk_user = ${idUsuario}
          WHERE s.rowid = ${idFranja}`,
    );
    return r.length > 0;
  }

  /** Borra una franja del usuario; 0 si la franja no es de él. */
  async eliminarFranja(tx: LegacyEjecutor, idUsuario: number, idFranja: number): Promise<number> {
    return this.afectadas(
      tx,
      sql`DELETE s FROM ${t('nomina_jornada_segmento')} s
          INNER JOIN ${t('nomina_jornada')} j ON j.rowid = s.fk_jornada AND j.fk_user = ${idUsuario}
          WHERE s.rowid = ${idFranja}`,
    );
  }

  /** Asigna (o quita, null) el perfil de horario; crea la jornada si no existe. */
  async asignarPerfil(
    tx: LegacyEjecutor,
    idUsuario: number,
    idPerfil: number | null,
  ): Promise<void> {
    const idJornada = await this.asegurarJornada(tx, idUsuario);
    await tx.execute(
      sql`UPDATE ${t('nomina_jornada')} SET fk_iac_profile = ${idPerfil}, active = 1
          WHERE rowid = ${idJornada}`,
    );
  }

  async cambiarActiva(tx: LegacyEjecutor, idUsuario: number, activa: boolean): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_jornada')} SET active = ${activa ? 1 : 0}
          WHERE fk_user = ${idUsuario}`,
    );
  }

  /** Borra todas las franjas y quita el perfil (resetJornada). */
  async reiniciar(tx: LegacyEjecutor, idUsuario: number): Promise<void> {
    await tx.execute(
      sql`DELETE s FROM ${t('nomina_jornada_segmento')} s
          INNER JOIN ${t('nomina_jornada')} j ON j.rowid = s.fk_jornada
          WHERE j.fk_user = ${idUsuario}`,
    );
    await tx.execute(
      sql`UPDATE ${t('nomina_jornada')} SET fk_iac_profile = NULL, tms = NOW()
          WHERE fk_user = ${idUsuario}`,
    );
  }
}

function aFranja(f: Fila): Franja {
  return {
    id: entero(f.rowid),
    dia: entero(f.day_of_week),
    inicio: hhmm(f.time_start),
    fin: hhmm(f.time_end),
  };
}
