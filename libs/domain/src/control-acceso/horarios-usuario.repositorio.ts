import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { FranjaAcceso } from './horario-acceso.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const hhmm = (v: unknown) => s(v).slice(0, 5);

export interface UsuarioHorarioFila {
  id: number;
  login: string;
  nombre: string;
  admin: boolean;
  /** Tiene fila en llx_iac_user_schedule. */
  conHorario: boolean;
  activo: boolean;
  idPerfil: number | null;
  perfil: string;
  /** Franjas propias guardadas (se usan solo sin perfil). */
  franjasPropias: number;
}

export interface FranjaUsuarioFila extends FranjaAcceso {
  id: number;
}

/** Horario de cada usuario (llx_iac_user_schedule y llx_iac_user_segment de integrosac). */
@Injectable()
export class HorariosUsuarioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private aUsuario(f: Fila): UsuarioHorarioFila {
    return {
      id: n(f.rowid),
      login: s(f.login),
      nombre: [s(f.firstname), s(f.lastname)].filter(Boolean).join(' ') || s(f.login),
      admin: n(f.admin) === 1,
      conHorario: f.us_id !== null && f.us_id !== undefined,
      activo: n(f.us_activo) === 1,
      idPerfil: f.fk_profile === null || f.fk_profile === undefined ? null : n(f.fk_profile),
      perfil: s(f.perfil),
      franjasPropias: n(f.propias),
    };
  }

  private consultaUsuarios(filtro: SQL): SQL {
    return sql`SELECT u.rowid, u.login, u.firstname, u.lastname, u.admin,
                      us.rowid AS us_id, us.active AS us_activo, us.fk_profile, p.label AS perfil,
                      (SELECT COUNT(*) FROM ${t('iac_user_segment')} g WHERE g.fk_user = u.rowid) AS propias
               FROM ${t('user')} u
               LEFT JOIN ${t('iac_user_schedule')} us ON us.fk_user = u.rowid
               LEFT JOIN ${t('iac_schedule_profile')} p ON p.rowid = us.fk_profile
               WHERE ${filtro}`;
  }

  /** Usuarios activos de la entidad con su horario. */
  async usuarios(entidad: number): Promise<UsuarioHorarioFila[]> {
    const r = await this.filas(
      sql`${this.consultaUsuarios(sql`u.statut = 1 AND u.entity IN (0, ${entidad})`)}
          ORDER BY u.admin DESC, u.lastname, u.firstname, u.login`,
    );
    return r.map((f) => this.aUsuario(f));
  }

  async usuario(
    id: number,
    entidad: number,
    ej: LegacyEjecutor = this.db,
  ): Promise<UsuarioHorarioFila | null> {
    const [f] = await this.filas(
      this.consultaUsuarios(sql`u.rowid = ${id} AND u.entity IN (0, ${entidad})`),
      ej,
    );
    return f ? this.aUsuario(f) : null;
  }

  /** Bloquea la fila del usuario mientras se cambia su horario. */
  async bloquearUsuario(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id} FOR UPDATE`);
  }

  async franjasPropias(
    idUsuario: number,
    ej: LegacyEjecutor = this.db,
  ): Promise<FranjaUsuarioFila[]> {
    const r = await this.filas(
      sql`SELECT rowid, day_of_week, time_start, time_end FROM ${t('iac_user_segment')}
          WHERE fk_user = ${idUsuario} ORDER BY day_of_week, time_start, rowid`,
      ej,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      dia: n(f.day_of_week),
      inicio: hhmm(f.time_start),
      fin: hhmm(f.time_end),
    }));
  }

  /** Franjas del perfil (solo horas, para revisar el acceso). */
  async franjasPerfil(idPerfil: number, ej: LegacyEjecutor = this.db): Promise<FranjaAcceso[]> {
    const r = await this.filas(
      sql`SELECT day_of_week, time_start, time_end FROM ${t('iac_schedule_segment')}
          WHERE fk_profile = ${idPerfil} ORDER BY day_of_week, time_start`,
      ej,
    );
    return r.map((f) => ({
      dia: n(f.day_of_week),
      inicio: hhmm(f.time_start),
      fin: hhmm(f.time_end),
    }));
  }

  /** Crea o cambia la fila del horario (setUserProfile/enableUserSchedule). */
  async fijarHorario(
    ej: LegacyEjecutor,
    idUsuario: number,
    d: { idPerfil: number | null; activo: boolean; ahora: string },
  ): Promise<void> {
    await ej.execute(
      sql`INSERT INTO ${t('iac_user_schedule')} (fk_user, fk_profile, active, date_created)
          VALUES (${idUsuario}, ${d.idPerfil}, ${d.activo ? 1 : 0}, ${d.ahora})
          ON DUPLICATE KEY UPDATE fk_profile = VALUES(fk_profile), active = VALUES(active)`,
    );
  }

  /** Quita el horario y las franjas propias (removeUserSchedule). */
  async quitarHorario(ej: LegacyEjecutor, idUsuario: number): Promise<void> {
    await ej.execute(sql`DELETE FROM ${t('iac_user_segment')} WHERE fk_user = ${idUsuario}`);
    await ej.execute(sql`DELETE FROM ${t('iac_user_schedule')} WHERE fk_user = ${idUsuario}`);
  }

  async quitarDiasPropios(ej: LegacyEjecutor, idUsuario: number, dias: number[]): Promise<number> {
    if (dias.length === 0) return 0;
    const [r] = await ej.execute(
      sql`DELETE FROM ${t('iac_user_segment')}
          WHERE fk_user = ${idUsuario}
            AND day_of_week IN (${sql.join(
              dias.map((d) => sql`${d}`),
              sql`, `,
            )})`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  async crearFranjasPropias(
    ej: LegacyEjecutor,
    idUsuario: number,
    dias: number[],
    franjas: Array<{ inicio: string; fin: string }>,
  ): Promise<void> {
    for (const dia of dias) {
      for (const f of franjas) {
        await ej.execute(
          sql`INSERT INTO ${t('iac_user_segment')} (fk_user, day_of_week, time_start, time_end)
              VALUES (${idUsuario}, ${dia}, ${`${f.inicio}:00`}, ${`${f.fin}:00`})`,
        );
      }
    }
  }

  /** Fila del horario del usuario (sin importar la entidad), o null si no tiene. */
  async horarioDe(idUsuario: number): Promise<{ activo: boolean; idPerfil: number | null } | null> {
    const [f] = await this.filas(
      sql`SELECT active, fk_profile FROM ${t('iac_user_schedule')} WHERE fk_user = ${idUsuario}`,
    );
    if (!f) return null;
    return {
      activo: n(f.active) === 1,
      idPerfil: f.fk_profile === null || f.fk_profile === undefined ? null : n(f.fk_profile),
    };
  }

  /** Usuarios activos de la entidad, sin administración, que no tienen horario. */
  async contarSinHorario(entidad: number): Promise<number> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('user')} u
          LEFT JOIN ${t('iac_user_schedule')} us ON us.fk_user = u.rowid
          WHERE u.statut = 1 AND u.admin = 0 AND u.entity IN (0, ${entidad}) AND us.rowid IS NULL`,
    );
    return n(f?.n);
  }

  /** Usuarios activos de la entidad que no tienen ese perfil encendido. */
  async contarFueraDePerfil(entidad: number, idPerfil: number): Promise<number> {
    const [f] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('user')} u
          LEFT JOIN ${t('iac_user_schedule')} us ON us.fk_user = u.rowid
          WHERE u.statut = 1 AND u.admin = 0 AND u.entity IN (0, ${entidad})
            AND (us.rowid IS NULL OR us.active = 0 OR us.fk_profile IS NULL OR us.fk_profile <> ${idPerfil})`,
    );
    return n(f?.n);
  }

  /** Pasa a todos los usuarios activos de la entidad al perfil, encendido (aplicarPerfil24hATodos). */
  async aplicarPerfilATodos(
    ej: LegacyEjecutor,
    entidad: number,
    idPerfil: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await ej.execute(
      sql`INSERT INTO ${t('iac_user_schedule')} (fk_user, fk_profile, active, date_created)
          SELECT u.rowid, ${idPerfil}, 1, ${ahora} FROM ${t('user')} u
          WHERE u.statut = 1 AND u.admin = 0 AND u.entity IN (0, ${entidad})
          ORDER BY u.rowid
          ON DUPLICATE KEY UPDATE fk_profile = VALUES(fk_profile), active = 1`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }
}
