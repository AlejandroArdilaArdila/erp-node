import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { FranjaValida } from './perfiles-horario.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const s = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
/** 'HH:MM' de un TIME ('08:00:00', '24:00:00'). */
const hhmm = (v: unknown): string | null => {
  const x = s(v);
  return x ? x.slice(0, 5) : null;
};
const fecha = (v: unknown): string | null => {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    const d = (x: number) => String(x).padStart(2, '0');
    return `${v.getFullYear()}-${d(v.getMonth() + 1)}-${d(v.getDate())} ${d(v.getHours())}:${d(v.getMinutes())}`;
  }
  return s(v).slice(0, 16);
};

export interface PerfilHorarioFila {
  id: number;
  nombre: string;
  descripcion: string;
  activo: boolean;
  creado: string | null;
  dias: number;
  franjas: number;
  usuarios: number;
}

export interface MarcacionFila {
  idTipo: number;
  hora: string | null;
  toleranciaMin: number | null;
  toleranciaMarcacionMin: number | null;
}

export interface FranjaFila {
  id: number;
  dia: number;
  inicio: string;
  fin: string;
  marcaciones: MarcacionFila[];
}

/** Perfiles de horario (llx_iac_schedule_profile/_segment/_marcacion de integrosac). */
@Injectable()
export class PerfilesHorarioRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private perfilDe(f: Fila): PerfilHorarioFila {
    return {
      id: n(f.rowid),
      nombre: s(f.label),
      descripcion: s(f.description),
      activo: n(f.active) === 1,
      creado: fecha(f.date_created),
      dias: n(f.dias),
      franjas: n(f.franjas),
      usuarios: n(f.usuarios),
    };
  }

  private readonly columnas = sql`p.rowid, p.label, p.description, p.active, p.date_created,
      (SELECT COUNT(DISTINCT s.day_of_week) FROM ${t('iac_schedule_segment')} s WHERE s.fk_profile = p.rowid) AS dias,
      (SELECT COUNT(*) FROM ${t('iac_schedule_segment')} s WHERE s.fk_profile = p.rowid) AS franjas,
      (SELECT COUNT(*) FROM ${t('iac_user_schedule')} u WHERE u.fk_profile = p.rowid) AS usuarios`;

  async perfiles(): Promise<PerfilHorarioFila[]> {
    const r = await this.filas(
      sql`SELECT ${this.columnas} FROM ${t('iac_schedule_profile')} p
          ORDER BY p.active DESC, p.label, p.rowid`,
    );
    return r.map((f) => this.perfilDe(f));
  }

  async perfil(id: number, ej: LegacyEjecutor = this.db): Promise<PerfilHorarioFila | null> {
    const [f] = await this.filas(
      sql`SELECT ${this.columnas} FROM ${t('iac_schedule_profile')} p WHERE p.rowid = ${id}`,
      ej,
    );
    return f ? this.perfilDe(f) : null;
  }

  /** Bloquea el perfil (para cambiar sus franjas sin cruzarse con otro guardado). */
  async bloquearPerfil(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(
      sql`SELECT rowid FROM ${t('iac_schedule_profile')} WHERE rowid = ${id} FOR UPDATE`,
      ej,
    );
    return r.length > 0;
  }

  async nombreUsado(nombre: string, exceptoId: number): Promise<boolean> {
    const r = await this.filas(
      sql`SELECT rowid FROM ${t('iac_schedule_profile')}
          WHERE LOWER(TRIM(label)) = LOWER(TRIM(${nombre})) AND rowid <> ${exceptoId}`,
    );
    return r.length > 0;
  }

  async franjas(idPerfil: number): Promise<FranjaFila[]> {
    const r = await this.filas(
      sql`SELECT s.rowid, s.day_of_week, s.time_start, s.time_end,
                 m.fk_tipo_marcacion, m.hora, m.tolerancia_min, m.tolerancia_marcacion_min
          FROM ${t('iac_schedule_segment')} s
          LEFT JOIN ${t('iac_schedule_marcacion')} m ON m.fk_segment = s.rowid
          WHERE s.fk_profile = ${idPerfil}
          ORDER BY s.day_of_week, s.time_start, s.rowid, m.hora, m.rowid`,
    );
    const porId = new Map<number, FranjaFila>();
    for (const f of r) {
      const id = n(f.rowid);
      let franja = porId.get(id);
      if (!franja) {
        franja = {
          id,
          dia: n(f.day_of_week),
          inicio: hhmm(f.time_start) ?? '00:00',
          fin: hhmm(f.time_end) ?? '00:00',
          marcaciones: [],
        };
        porId.set(id, franja);
      }
      if (f.fk_tipo_marcacion !== null && f.fk_tipo_marcacion !== undefined) {
        franja.marcaciones.push({
          idTipo: n(f.fk_tipo_marcacion),
          hora: hhmm(f.hora),
          toleranciaMin: f.tolerancia_min === null ? null : n(f.tolerancia_min),
          toleranciaMarcacionMin:
            f.tolerancia_marcacion_min === null ? null : n(f.tolerancia_marcacion_min),
        });
      }
    }
    return [...porId.values()];
  }

  async crear(
    ej: LegacyEjecutor,
    d: { nombre: string; descripcion: string; idUsuario: number; ahora: string },
  ): Promise<number> {
    const [r] = await ej.execute(
      sql`INSERT INTO ${t('iac_schedule_profile')}
            (label, description, active, date_created, fk_user_create)
          VALUES (${d.nombre}, ${d.descripcion || null}, 1, ${d.ahora}, ${d.idUsuario})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async editar(
    ej: LegacyEjecutor,
    id: number,
    d: { nombre: string; descripcion: string; activo: boolean },
  ): Promise<void> {
    await ej.execute(
      sql`UPDATE ${t('iac_schedule_profile')}
          SET label = ${d.nombre}, description = ${d.descripcion || null}, active = ${d.activo ? 1 : 0}
          WHERE rowid = ${id}`,
    );
  }

  /** Borra el perfil; sus franjas y marcaciones caen por la llave foránea (ON DELETE CASCADE). */
  async eliminar(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`DELETE FROM ${t('iac_schedule_profile')} WHERE rowid = ${id}`);
  }

  /** Quita las franjas de esos días (con sus marcaciones, por cascada). */
  async quitarDias(ej: LegacyEjecutor, idPerfil: number, dias: number[]): Promise<number> {
    if (dias.length === 0) return 0;
    const [r] = await ej.execute(
      sql`DELETE FROM ${t('iac_schedule_segment')}
          WHERE fk_profile = ${idPerfil}
            AND day_of_week IN (${sql.join(
              dias.map((d) => sql`${d}`),
              sql`, `,
            )})`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows;
  }

  /** Una franja por día con todas sus marcaciones (addSegmentToProfile). */
  async crearFranjas(ej: LegacyEjecutor, idPerfil: number, f: FranjaValida): Promise<void> {
    for (const dia of f.dias) {
      const [r] = await ej.execute(
        sql`INSERT INTO ${t('iac_schedule_segment')} (fk_profile, day_of_week, time_start, time_end)
            VALUES (${idPerfil}, ${dia}, ${`${f.inicio}:00`}, ${`${f.fin}:00`})`,
      );
      const idFranja = (r as unknown as { insertId: number }).insertId;
      for (const m of f.marcaciones) {
        await ej.execute(
          sql`INSERT INTO ${t('iac_schedule_marcacion')}
                (fk_segment, fk_tipo_marcacion, hora, tolerancia_min, tolerancia_marcacion_min)
              VALUES (${idFranja}, ${m.idTipo}, ${`${m.hora}:00`}, ${m.toleranciaMin},
                      ${m.toleranciaMarcacionMin})`,
        );
      }
    }
  }
}
