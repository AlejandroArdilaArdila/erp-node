import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type {
  ConfirmacionExceso,
  DiaManual,
  DiaTurno,
  ExcesoGuardado,
  ExtraAprobada,
} from './recargos.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;

const fecha = (v: unknown) => (texto(v) ?? '').slice(0, 10);
const lista = (ids: readonly number[]) =>
  sql.join(
    ids.map((i) => sql`${i}`),
    sql`, `,
  );

/** Columnas de origen de una novedad que pinta Turnos. */
export type ColumnaNovedad = 'fk_vacacion' | 'fk_incapacidad' | 'fk_licencia' | 'fk_inasistencia';

/**
 * Novedades que pintan Turnos (NominaTurnos::NOVEDADES): tabla, fechas, código y si la fecha de
 * fin es el día de regreso (exclusiva). Vacaciones guardan el último día (inclusiva).
 */
export const NOVEDADES: Record<
  ColumnaNovedad,
  { tabla: string; inicio: string; fin: string; codigo: string; finExclusivo: boolean }
> = {
  fk_vacacion: {
    tabla: 'vacaciones',
    inicio: 'inicia_vacaciones',
    fin: 'vuelve_vacaciones',
    codigo: 'V',
    finExclusivo: false,
  },
  fk_incapacidad: {
    tabla: 'incapacidades',
    inicio: 'fechaInicio',
    fin: 'fechaFin',
    codigo: 'I',
    finExclusivo: true,
  },
  fk_licencia: {
    tabla: 'licencias',
    inicio: 'fecha_ida',
    fin: 'fecha_vuelta',
    codigo: 'L',
    finExclusivo: true,
  },
  fk_inasistencia: {
    tabla: 'inasistencias',
    inicio: 'fecha_inicio',
    fin: 'fecha_fin',
    codigo: 'X',
    finExclusivo: true,
  },
};
export const COLUMNAS_NOVEDAD = Object.keys(NOVEDADES) as ColumnaNovedad[];

export interface Rol {
  id: number;
  codigo: string;
  descripcion: string;
}

export interface Concepto {
  id: number;
  fkRol: number | null;
  codigo: string;
  horas: string;
  horaInicio: string | null;
  horaFin: string | null;
  aplicaAlmuerzo: boolean;
  horaInicioAlmuerzo: string | null;
  duracionAlmuerzoMin: number | null;
  aplicaBreak: boolean;
  horaInicioBreak: string | null;
  duracionBreakMin: number | null;
  esLaborable: boolean;
  descripcion: string;
  color: string;
  activo: boolean;
}

export type DatosConcepto = Omit<Concepto, 'id' | 'activo' | 'fkRol'>;

export interface Empleado {
  id: number;
  nombres: string;
  apellidos: string;
  cedula: string | null;
  rol: number | null;
  rolDescripcion: string | null;
}

export interface Asignacion {
  id: number;
  idUsuario: number;
  fecha: string;
  idTipo: number;
  codigo: string;
  color: string;
  horas: string;
  horaInicio: string | null;
  horaFin: string | null;
  horasManual: string | null;
  manualInicio: string | null;
  manualFin: string | null;
  esLaborable: boolean;
  descripcion: string;
  origen: Record<ColumnaNovedad, number | null>;
  comentarioFichaje: string | null;
  fichado: boolean;
  confirmadoSinFichaje: boolean;
}

export interface Periodo {
  id: number;
  inicio: string;
  fin: string;
  vinculado: boolean;
}

export interface RangoNovedad {
  idUsuario: number;
  inicio: string;
  fin: string;
  id: number;
}

export interface Marca {
  idUsuario: number;
  tipo: number;
  fechaHora: string;
  origen: string | null;
  observaciones: string | null;
}

export interface EntradaLog {
  idAsignacion: number;
  idUsuario: number;
  fecha: string;
  accion: 1 | 2 | 3;
  anterior: string | null;
  nuevo: string | null;
  idActor: number;
  ahora: string;
}

function aConcepto(f: Fila): Concepto {
  return {
    id: entero(f.rowid),
    fkRol: enteroONulo(f.fk_rol) || null,
    codigo: texto(f.codigo) ?? '',
    horas: texto(f.horas) ?? '0',
    horaInicio: texto(f.hora_inicio),
    horaFin: texto(f.hora_fin),
    aplicaAlmuerzo: entero(f.aplica_almuerzo) !== 0,
    horaInicioAlmuerzo: texto(f.hora_inicio_almuerzo),
    duracionAlmuerzoMin: enteroONulo(f.duracion_almuerzo_min),
    aplicaBreak: entero(f.aplica_break) !== 0,
    horaInicioBreak: texto(f.hora_inicio_break),
    duracionBreakMin: enteroONulo(f.duracion_break_min),
    esLaborable: entero(f.es_laborable) !== 0,
    descripcion: texto(f.descripcion) ?? '',
    color: texto(f.color) ?? '',
    activo: entero(f.active) !== 0,
  };
}

const COLUMNAS_CONCEPTO = sql.raw(
  'rowid, fk_rol, codigo, horas, hora_inicio, hora_fin, aplica_almuerzo, hora_inicio_almuerzo, ' +
    'duracion_almuerzo_min, aplica_break, hora_inicio_break, duracion_break_min, es_laborable, ' +
    'descripcion, color, active',
);

/** Marcas de entrada/salida reales del día (integrostime); sin la tabla, 0. */
const marcasCiclo = (conRegistro: boolean) =>
  conRegistro
    ? sql`(SELECT COUNT(DISTINCT re.tipo) FROM ${t('integrostime_registro')} re
           WHERE re.fk_user = a.fk_user AND re.fecha_hora >= a.fecha
             AND re.fecha_hora < a.fecha + INTERVAL 1 DAY
             AND re.tipo IN (1, 4) AND re.status = 1)`
    : sql`0`;

/** ¿Hay una marca de entrada real ese día? */
const fichado = (conRegistro: boolean) =>
  conRegistro
    ? sql`(SELECT COUNT(*) FROM ${t('integrostime_registro')} re
           WHERE re.fk_user = a.fk_user AND re.fecha_hora >= a.fecha
             AND re.fecha_hora < a.fecha + INTERVAL 1 DAY AND re.tipo = 1 AND re.status = 1)`
    : sql`0`;

/**
 * Turnos rotativos de nómina (custom/nomina/class/nomina_turnos.class.php): catálogo de conceptos
 * (llx_nomina_turnos_tipo), asignaciones por empleado y día (llx_nomina_turnos_asignacion, baja
 * lógica, con su historial en _log), estado del período (llx_nomina_turnos_periodo) y exceso
 * semanal confirmado (llx_nomina_turnos_exceso_semana). Lee las marcas y horas extra de integrostime
 * (llx_integrostime_registro / _horas_extra) y las novedades (vacaciones, incapacidades, licencias,
 * inasistencias) solo para leer.
 */
@Injectable()
export class TurnosRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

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

  private async insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return Number((r as unknown as { insertId: number }).insertId);
  }

  // ── Catálogo ────────────────────────────────────────────────────────────────────────────

  async roles(ej: LegacyEjecutor): Promise<Rol[]> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, codigo, descripcion FROM ${t('c_nomina_roles')}
          WHERE active = 1 ORDER BY descripcion`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      codigo: texto(f.codigo) ?? '',
      descripcion: texto(f.descripcion) ?? '',
    }));
  }

  async existeRol(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('c_nomina_roles')} WHERE rowid = ${id}`,
    );
    return r.length > 0;
  }

  /** Conceptos activos generales (rol null) o de un rol. */
  async conceptos(ej: LegacyEjecutor, rol: number | null): Promise<Concepto[]> {
    const r = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS_CONCEPTO} FROM ${t('nomina_turnos_tipo')}
          WHERE ${rol === null ? sql`fk_rol IS NULL` : sql`fk_rol = ${rol}`} AND active = 1
          ORDER BY rowid`,
    );
    return r.map(aConcepto);
  }

  async concepto(ej: LegacyEjecutor, id: number, bloquear = false): Promise<Concepto | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS_CONCEPTO} FROM ${t('nomina_turnos_tipo')} WHERE rowid = ${id}
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    return f ? aConcepto(f) : null;
  }

  /** Conceptos activos de algún rol con esos códigos, con la descripción del rol. */
  async conceptosDeRolesConCodigos(
    ej: LegacyEjecutor,
    codigos: string[],
  ): Promise<Array<{ codigo: string; fkRol: number; horas: string; rolDescripcion: string }>> {
    if (codigos.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT tt.codigo, tt.fk_rol, tt.horas, r.descripcion AS rol_descripcion
          FROM ${t('nomina_turnos_tipo')} tt
          INNER JOIN ${t('c_nomina_roles')} r ON r.rowid = tt.fk_rol
          WHERE tt.codigo IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )}) AND tt.fk_rol IS NOT NULL AND tt.active = 1
          ORDER BY tt.rowid`,
    );
    return r.map((f) => ({
      codigo: texto(f.codigo) ?? '',
      fkRol: entero(f.fk_rol),
      horas: texto(f.horas) ?? '0',
      rolDescripcion: texto(f.rol_descripcion) ?? '',
    }));
  }

  /** ¿Hay otro concepto activo con ese código en el mismo alcance (null = generales)? */
  async codigoExiste(
    ej: LegacyEjecutor,
    rol: number | null,
    codigo: string,
    excluir: number,
  ): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('nomina_turnos_tipo')}
          WHERE ${rol === null ? sql`fk_rol IS NULL` : sql`fk_rol = ${rol}`}
            AND codigo = ${codigo} AND active = 1 AND rowid <> ${excluir}
          FOR UPDATE`,
    );
    return r.length > 0;
  }

  async crearConcepto(tx: LegacyEjecutor, rol: number | null, d: DatosConcepto): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_turnos_tipo')}
            (fk_rol, codigo, horas, hora_inicio, hora_fin, aplica_almuerzo, hora_inicio_almuerzo,
             duracion_almuerzo_min, aplica_break, hora_inicio_break, duracion_break_min,
             es_laborable, descripcion, color, active)
          VALUES (${rol}, ${d.codigo}, ${d.horas}, ${d.horaInicio}, ${d.horaFin},
                  ${d.aplicaAlmuerzo ? 1 : 0}, ${d.horaInicioAlmuerzo}, ${d.duracionAlmuerzoMin},
                  ${d.aplicaBreak ? 1 : 0}, ${d.horaInicioBreak}, ${d.duracionBreakMin},
                  ${d.esLaborable ? 1 : 0}, ${d.descripcion}, ${d.color}, 1)`,
    );
  }

  async actualizarConcepto(tx: LegacyEjecutor, id: number, d: DatosConcepto): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_turnos_tipo')}
          SET codigo = ${d.codigo}, horas = ${d.horas}, hora_inicio = ${d.horaInicio},
              hora_fin = ${d.horaFin}, aplica_almuerzo = ${d.aplicaAlmuerzo ? 1 : 0},
              hora_inicio_almuerzo = ${d.horaInicioAlmuerzo},
              duracion_almuerzo_min = ${d.duracionAlmuerzoMin},
              aplica_break = ${d.aplicaBreak ? 1 : 0}, hora_inicio_break = ${d.horaInicioBreak},
              duracion_break_min = ${d.duracionBreakMin}, es_laborable = ${d.esLaborable ? 1 : 0},
              descripcion = ${d.descripcion}, color = ${d.color}
          WHERE rowid = ${id}`,
    );
  }

  /** Baja lógica de un concepto; 0 si no existe. */
  async bajaConcepto(tx: LegacyEjecutor, id: number): Promise<number> {
    return this.afectadas(
      tx,
      sql`UPDATE ${t('nomina_turnos_tipo')} SET active = 0 WHERE rowid = ${id}`,
    );
  }

  /** rowid de los conceptos generales activos con esos códigos. */
  async generalesPorCodigo(ej: LegacyEjecutor, codigos: string[]): Promise<Map<string, number>> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid, codigo FROM ${t('nomina_turnos_tipo')}
          WHERE fk_rol IS NULL AND active = 1 AND codigo IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})
          ORDER BY rowid`,
    );
    return new Map(r.map((f) => [texto(f.codigo) ?? '', entero(f.rowid)]));
  }

  // ── Empleados ───────────────────────────────────────────────────────────────────────────

  /** Empleados activos rotativos (es_rotativo = 1) con su rol (getEmpleadosRotativos). */
  async empleadosRotativos(ej: LegacyEjecutor): Promise<Empleado[]> {
    const r = await this.filas(
      ej,
      sql`SELECT u.rowid, u.firstname, u.lastname, ue.cedula, ue.rol_nomina,
                 r.descripcion AS rol_descripcion
          FROM ${t('user')} u
          INNER JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          LEFT JOIN ${t('c_nomina_roles')} r ON r.rowid = ue.rol_nomina
          WHERE u.statut = 1 AND ue.es_rotativo = 1 AND NOT (u.admin = 1 AND u.entity = 0)
          ORDER BY u.lastname, u.firstname, u.rowid`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      nombres: texto(f.firstname) ?? '',
      apellidos: texto(f.lastname) ?? '',
      cedula: texto(f.cedula),
      rol: enteroONulo(f.rol_nomina),
      rolDescripcion: texto(f.rol_descripcion),
    }));
  }

  /** Bloquea (FOR UPDATE) las filas de los usuarios; devuelve los que existen. */
  async bloquearUsuarios(tx: LegacyEjecutor, ids: readonly number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('user')} WHERE rowid IN (${lista(ids)}) ORDER BY rowid FOR UPDATE`,
    );
    return new Set(r.map((f) => entero(f.rowid)));
  }

  async existeUsuario(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const r = await this.filas(ej, sql`SELECT rowid FROM ${t('user')} WHERE rowid = ${id}`);
    return r.length > 0;
  }

  async rolEmpleado(ej: LegacyEjecutor, id: number): Promise<number | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rol_nomina FROM ${t('user_extrafields')} WHERE fk_object = ${id} LIMIT 1`,
    );
    return f ? enteroONulo(f.rol_nomina) : null;
  }

  async nombres(ej: LegacyEjecutor, ids: readonly number[]): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const r = await this.filas(
      ej,
      sql`SELECT rowid, firstname, lastname FROM ${t('user')} WHERE rowid IN (${lista(ids)})`,
    );
    return new Map(
      r.map((f) => [
        entero(f.rowid),
        `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim(),
      ]),
    );
  }

  /** Días de la semana con franjas en el horario laboral activo (propio o perfil de integrosac). */
  async diasHorario(
    ej: LegacyEjecutor,
    ids: readonly number[],
    conPerfiles: boolean,
  ): Promise<Map<number, Set<number>>> {
    const out = new Map<number, Set<number>>();
    if (ids.length === 0) return out;
    const consultas = [
      sql`SELECT j.fk_user, s.day_of_week FROM ${t('nomina_jornada')} j
          JOIN ${t('nomina_jornada_segmento')} s ON s.fk_jornada = j.rowid
          WHERE j.active = 1 AND j.fk_iac_profile IS NULL AND j.fk_user IN (${lista(ids)})`,
    ];
    if (conPerfiles) {
      consultas.push(
        sql`SELECT j.fk_user, s.day_of_week FROM ${t('nomina_jornada')} j
            JOIN ${t('iac_schedule_segment')} s ON s.fk_profile = j.fk_iac_profile
            WHERE j.active = 1 AND j.fk_iac_profile IS NOT NULL AND j.fk_user IN (${lista(ids)})`,
      );
    }
    for (const c of consultas) {
      for (const f of await this.filas(ej, c)) {
        const id = entero(f.fk_user);
        const dias = out.get(id) ?? new Set<number>();
        dias.add(entero(f.day_of_week));
        out.set(id, dias);
      }
    }
    return out;
  }

  // ── Asignaciones ────────────────────────────────────────────────────────────────────────

  /** Asignaciones activas en un rango (getAsignacionesRango), de todos los empleados. */
  async asignacionesRango(
    ej: LegacyEjecutor,
    inicio: string,
    fin: string,
    conRegistro: boolean,
  ): Promise<Asignacion[]> {
    const r = await this.filas(
      ej,
      sql`SELECT a.rowid, a.fk_user, a.fecha, a.fk_turno_tipo, a.horas_manual,
                 a.horas_manual_inicio, a.horas_manual_fin, a.fk_vacacion, a.fk_incapacidad,
                 a.fk_licencia, a.fk_inasistencia, a.confirmado_sin_fichaje,
                 ${conRegistro ? sql`r.observaciones` : sql`NULL`} AS comentario_fichaje,
                 tt.codigo, tt.color, tt.horas, tt.hora_inicio, tt.hora_fin, tt.es_laborable,
                 tt.descripcion, ${fichado(conRegistro)} AS fichado
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          ${
            conRegistro
              ? sql`LEFT JOIN ${t('integrostime_registro')} r ON r.rowid = a.fk_integrostime_registro`
              : sql``
          }
          WHERE a.active = 1 AND a.fecha BETWEEN ${inicio} AND ${fin}
          ORDER BY a.fk_user, a.fecha, a.rowid`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      idTipo: entero(f.fk_turno_tipo),
      codigo: texto(f.codigo) ?? '',
      color: texto(f.color) ?? '',
      horas: texto(f.horas) ?? '0',
      horaInicio: texto(f.hora_inicio),
      horaFin: texto(f.hora_fin),
      horasManual: texto(f.horas_manual),
      manualInicio: texto(f.horas_manual_inicio),
      manualFin: texto(f.horas_manual_fin),
      esLaborable: entero(f.es_laborable) !== 0,
      descripcion: texto(f.descripcion) ?? '',
      origen: {
        fk_vacacion: enteroONulo(f.fk_vacacion) || null,
        fk_incapacidad: enteroONulo(f.fk_incapacidad) || null,
        fk_licencia: enteroONulo(f.fk_licencia) || null,
        fk_inasistencia: enteroONulo(f.fk_inasistencia) || null,
      },
      comentarioFichaje: texto(f.comentario_fichaje),
      fichado: entero(f.fichado) > 0,
      confirmadoSinFichaje: entero(f.confirmado_sin_fichaje) !== 0,
    }));
  }

  /** La asignación activa de un empleado en un día, bloqueada (FOR UPDATE). */
  async asignacionDelDia(
    tx: LegacyEjecutor,
    idUsuario: number,
    dia: string,
  ): Promise<{
    id: number;
    idTipo: number;
    codigo: string;
    origen: Record<ColumnaNovedad, number | null>;
  } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT a.rowid, a.fk_turno_tipo, a.fk_vacacion, a.fk_incapacidad, a.fk_licencia,
                 a.fk_inasistencia, tt.codigo
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.fk_user = ${idUsuario} AND a.fecha = ${dia} AND a.active = 1
          ORDER BY a.rowid LIMIT 1 FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idTipo: entero(f.fk_turno_tipo),
      codigo: texto(f.codigo) ?? '',
      origen: origenDe(f),
    };
  }

  /** Una asignación activa por id, bloqueada, con su concepto y si ya fichó ese día. */
  async asignacion(
    tx: LegacyEjecutor,
    id: number,
    conRegistro: boolean,
  ): Promise<{
    id: number;
    idUsuario: number;
    fecha: string;
    codigo: string;
    esLaborable: boolean;
    fichado: boolean;
    origen: Record<ColumnaNovedad, number | null>;
  } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT a.rowid, a.fk_user, a.fecha, a.fk_vacacion, a.fk_incapacidad, a.fk_licencia,
                 a.fk_inasistencia, tt.codigo, tt.es_laborable, ${fichado(conRegistro)} AS fichado
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.rowid = ${id} AND a.active = 1 LIMIT 1 FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      codigo: texto(f.codigo) ?? '',
      esLaborable: entero(f.es_laborable) !== 0,
      fichado: entero(f.fichado) > 0,
      origen: origenDe(f),
    };
  }

  async crearAsignacion(
    tx: LegacyEjecutor,
    a: {
      idUsuario: number;
      fecha: string;
      idTipo: number;
      idActor: number;
      ahora: string;
      origen?: Partial<Record<ColumnaNovedad, number>>;
      /** Marcación de Control de tiempo que la creó (rotativo que eligió su turno). */
      idRegistro?: number;
    },
  ): Promise<number> {
    const o = a.origen ?? {};
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_turnos_asignacion')}
            (fk_user, fecha, fk_turno_tipo, fk_user_creat, active, fk_vacacion, fk_incapacidad,
             fk_licencia, fk_inasistencia, fk_integrostime_registro, tms)
          VALUES (${a.idUsuario}, ${a.fecha}, ${a.idTipo}, ${a.idActor}, 1,
                  ${o.fk_vacacion ?? null}, ${o.fk_incapacidad ?? null}, ${o.fk_licencia ?? null},
                  ${o.fk_inasistencia ?? null}, ${a.idRegistro ?? null}, ${a.ahora})`,
    );
  }

  async cambiarTipo(
    tx: LegacyEjecutor,
    id: number,
    idTipo: number,
    idActor: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_turnos_asignacion')}
          SET fk_turno_tipo = ${idTipo}, fk_user_modif = ${idActor}, tms = ${ahora}
          WHERE rowid = ${id}`,
    );
  }

  /** Vuelve la celda a F y le quita el origen (liberarNovedad en un domingo o festivo). */
  async pasarAF(
    tx: LegacyEjecutor,
    id: number,
    idF: number,
    idActor: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_turnos_asignacion')}
          SET fk_turno_tipo = ${idF}, fk_vacacion = NULL, fk_incapacidad = NULL,
              fk_licencia = NULL, fk_inasistencia = NULL, fk_user_modif = ${idActor}, tms = ${ahora}
          WHERE rowid = ${id}`,
    );
  }

  async baja(tx: LegacyEjecutor, id: number, idActor: number, ahora: string): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_turnos_asignacion')}
          SET active = 0, fk_user_modif = ${idActor}, tms = ${ahora} WHERE rowid = ${id}`,
    );
  }

  async horasManual(
    tx: LegacyEjecutor,
    id: number,
    h: { horas: string; inicio: string; fin: string } | null,
    idActor: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_turnos_asignacion')}
          SET horas_manual = ${h?.horas ?? null}, horas_manual_inicio = ${h?.inicio ?? null},
              horas_manual_fin = ${h?.fin ?? null}, fk_user_modif = ${idActor}, tms = ${ahora}
          WHERE rowid = ${id}`,
    );
  }

  async confirmarSinFichaje(
    tx: LegacyEjecutor,
    id: number,
    idActor: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('nomina_turnos_asignacion')}
          SET confirmado_sin_fichaje = 1, fk_user_confirmo = ${idActor}, fecha_confirmo = ${ahora}
          WHERE rowid = ${id}`,
    );
  }

  /** Historial de la celda (_registrarLog). */
  async registrarLog(tx: LegacyEjecutor, e: EntradaLog): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('nomina_turnos_asignacion_log')}
            (fk_turnos_asignacion, fk_user, fecha_turno, accion, codigo_anterior, codigo_nuevo,
             fk_user_accion, tms)
          VALUES (${e.idAsignacion}, ${e.idUsuario}, ${e.fecha}, ${e.accion}, ${e.anterior},
                  ${e.nuevo}, ${e.idActor}, ${e.ahora})`,
    );
  }

  async historialCelda(
    ej: LegacyEjecutor,
    idUsuario: number,
    dia: string,
  ): Promise<
    Array<{
      accion: number;
      anterior: string | null;
      nuevo: string | null;
      usuario: string;
      tms: string | null;
    }>
  > {
    const r = await this.filas(
      ej,
      sql`SELECT l.accion, l.codigo_anterior, l.codigo_nuevo, l.tms, u.firstname, u.lastname
          FROM ${t('nomina_turnos_asignacion_log')} l
          INNER JOIN ${t('user')} u ON u.rowid = l.fk_user_accion
          WHERE l.fk_user = ${idUsuario} AND l.fecha_turno = ${dia}
          ORDER BY l.rowid DESC`,
    );
    return r.map((f) => ({
      accion: entero(f.accion),
      anterior: texto(f.codigo_anterior),
      nuevo: texto(f.codigo_nuevo),
      usuario: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim(),
      tms: texto(f.tms),
    }));
  }

  /** Asignaciones activas de esos empleados en el rango, bloqueadas, para bajas en bloque. */
  async activasDe(
    tx: LegacyEjecutor,
    ids: readonly number[],
    inicio: string,
    fin: string,
  ): Promise<
    Array<{
      id: number;
      idUsuario: number;
      fecha: string;
      codigo: string;
      origen: Record<ColumnaNovedad, number | null>;
    }>
  > {
    if (ids.length === 0) return [];
    const r = await this.filas(
      tx,
      sql`SELECT a.rowid, a.fk_user, a.fecha, a.fk_vacacion, a.fk_incapacidad, a.fk_licencia,
                 a.fk_inasistencia, tt.codigo
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.active = 1 AND a.fecha BETWEEN ${inicio} AND ${fin}
            AND a.fk_user IN (${lista(ids)})
          ORDER BY a.rowid FOR UPDATE`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      codigo: texto(f.codigo) ?? '',
      origen: origenDe(f),
    }));
  }

  /** Asignaciones activas que vienen de una novedad en el rango (_quitarDiasSinRegistro). */
  async conNovedadEnRango(
    tx: LegacyEjecutor,
    inicio: string,
    fin: string,
  ): Promise<
    Array<{
      id: number;
      idUsuario: number;
      fecha: string;
      codigo: string;
      origen: Record<ColumnaNovedad, number | null>;
    }>
  > {
    const r = await this.filas(
      tx,
      sql`SELECT a.rowid, a.fk_user, a.fecha, a.fk_vacacion, a.fk_incapacidad, a.fk_licencia,
                 a.fk_inasistencia, tt.codigo
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.active = 1 AND a.fecha BETWEEN ${inicio} AND ${fin}
            AND (a.fk_vacacion IS NOT NULL OR a.fk_incapacidad IS NOT NULL
                 OR a.fk_licencia IS NOT NULL OR a.fk_inasistencia IS NOT NULL)
          ORDER BY a.rowid FOR UPDATE`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      codigo: texto(f.codigo) ?? '',
      origen: origenDe(f),
    }));
  }

  /** Asignaciones activas de una novedad (liberarNovedad), opcionalmente solo esas fechas. */
  async deNovedad(
    tx: LegacyEjecutor,
    columna: ColumnaNovedad,
    idNovedad: number,
    fechas: readonly string[] | null,
  ): Promise<Array<{ id: number; idUsuario: number; fecha: string; codigo: string }>> {
    const r = await this.filas(
      tx,
      sql`SELECT a.rowid, a.fk_user, a.fecha, tt.codigo
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.active = 1 AND a.${sql.raw(columna)} = ${idNovedad}
          ${
            fechas
              ? sql`AND a.fecha IN (${sql.join(
                  fechas.map((f) => sql`${f}`),
                  sql`, `,
                )})`
              : sql``
          }
          ORDER BY a.rowid FOR UPDATE`,
    );
    return r.map((f) => ({
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      codigo: texto(f.codigo) ?? '',
    }));
  }

  /** Empleado y fechas de una novedad, y si es rotativo (sincronizarNovedad). */
  async novedad(
    tx: LegacyEjecutor,
    columna: ColumnaNovedad,
    id: number,
  ): Promise<{ idUsuario: number; inicio: string; fin: string; esRotativo: boolean } | null> {
    const c = NOVEDADES[columna];
    const [f] = await this.filas(
      tx,
      sql`SELECT n.fk_user, DATE(n.${sql.raw(c.inicio)}) AS ini, DATE(n.${sql.raw(c.fin)}) AS fin,
                 COALESCE(ue.es_rotativo, 0) AS es_rotativo
          FROM ${t(c.tabla)} n
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = n.fk_user
          WHERE n.rowid = ${id}`,
    );
    if (!f) return null;
    return {
      idUsuario: entero(f.fk_user),
      inicio: fecha(f.ini),
      fin: fecha(f.fin),
      esRotativo: entero(f.es_rotativo) !== 0,
    };
  }

  /** Fechas con asignación activa de esa novedad fuera de [inicio, fin]. */
  async fechasDeNovedadFuera(
    tx: LegacyEjecutor,
    columna: ColumnaNovedad,
    id: number,
    inicio: string,
    fin: string,
  ): Promise<string[]> {
    const r = await this.filas(
      tx,
      sql`SELECT fecha FROM ${t('nomina_turnos_asignacion')}
          WHERE active = 1 AND ${sql.raw(columna)} = ${id} AND (fecha < ${inicio} OR fecha > ${fin})`,
    );
    return r.map((f) => fecha(f.fecha));
  }

  /** "empleado|fecha" de las asignaciones activas de esos empleados en el rango. */
  async ocupadas(
    tx: LegacyEjecutor,
    ids: readonly number[],
    inicio: string,
    fin: string,
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const r = await this.filas(
      tx,
      sql`SELECT fk_user, fecha FROM ${t('nomina_turnos_asignacion')}
          WHERE active = 1 AND fecha BETWEEN ${inicio} AND ${fin} AND fk_user IN (${lista(ids)})`,
    );
    return new Set(r.map((f) => `${entero(f.fk_user)}|${fecha(f.fecha)}`));
  }

  /**
   * Rangos de una novedad que se cruzan con [inicio, fin], por empleado (_rangosPorEmpleado). Si
   * la fecha de fin es el día de regreso, el rango termina el día anterior.
   */
  async rangosNovedad(
    ej: LegacyEjecutor,
    columna: ColumnaNovedad,
    inicio: string,
    fin: string,
  ): Promise<RangoNovedad[]> {
    const c = NOVEDADES[columna];
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, ${sql.raw(c.inicio)} AS f_inicio, ${sql.raw(c.fin)} AS f_fin, rowid
          FROM ${t(c.tabla)}
          WHERE ${sql.raw(c.inicio)} <= ${fin}
            AND ${sql.raw(c.fin)} ${c.finExclusivo ? sql`>` : sql`>=`} ${inicio}
          ORDER BY rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      inicio: fecha(f.f_inicio),
      fin: fecha(f.f_fin),
      id: entero(f.rowid),
    }));
  }

  // ── Período ─────────────────────────────────────────────────────────────────────────────

  async periodo(
    ej: LegacyEjecutor,
    inicio: string,
    fin: string,
    bloquear = false,
  ): Promise<Periodo | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, periodo_inicio, periodo_fin, vinculado FROM ${t('nomina_turnos_periodo')}
          WHERE periodo_inicio = ${inicio} AND periodo_fin = ${fin} LIMIT 1
          ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      inicio: fecha(f.periodo_inicio),
      fin: fecha(f.periodo_fin),
      vinculado: entero(f.vinculado) !== 0,
    };
  }

  /**
   * Crea el período en borrador si no existe (UNIQUE inicio/fin). Busca antes de insertar: un
   * INSERT IGNORE sobre uno que ya existe gasta un id del autoincremento cada vez que se abre.
   */
  async crearPeriodo(tx: LegacyEjecutor, inicio: string, fin: string, idActor: number) {
    const existe = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('nomina_turnos_periodo')}
          WHERE periodo_inicio = ${inicio} AND periodo_fin = ${fin} LIMIT 1`,
    );
    if (existe.length > 0) return;
    await tx.execute(
      sql`INSERT IGNORE INTO ${t('nomina_turnos_periodo')}
            (periodo_inicio, periodo_fin, vinculado, fk_user_creat)
          VALUES (${inicio}, ${fin}, 0, ${idActor})`,
    );
  }

  async cambiarVinculo(
    tx: LegacyEjecutor,
    id: number,
    vinculado: boolean,
    idActor: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(
      vinculado
        ? sql`UPDATE ${t('nomina_turnos_periodo')}
              SET vinculado = 1, fk_user_vinculo = ${idActor}, fecha_vinculo = ${ahora}
              WHERE rowid = ${id}`
        : sql`UPDATE ${t('nomina_turnos_periodo')}
              SET vinculado = 0, fk_user_vinculo = NULL, fecha_vinculo = NULL
              WHERE rowid = ${id}`,
    );
  }

  /** ¿El último período que contiene la fecha está vinculado? (_periodoVinculadoParaFecha). */
  async vinculadoParaFecha(ej: LegacyEjecutor, dia: string): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT vinculado FROM ${t('nomina_turnos_periodo')}
          WHERE periodo_inicio <= ${dia} AND periodo_fin >= ${dia}
          ORDER BY rowid DESC LIMIT 1`,
    );
    return f ? entero(f.vinculado) !== 0 : false;
  }

  // ── Lo que se le pasa a la liquidación ──────────────────────────────────────────────────

  /**
   * Turnos laborables de esos empleados en el rango, con las marcas de entrada/salida del día.
   * `conHorario`: solo los que tienen hora de inicio y fin (recargo); si no, los que tienen horas
   * (exceso semanal).
   */
  async turnosLaborables(
    ej: LegacyEjecutor,
    ids: readonly number[],
    inicio: string,
    fin: string,
    opciones: { conHorario: boolean; conRegistro: boolean },
  ): Promise<DiaTurno[]> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT a.fk_user, a.fecha, a.confirmado_sin_fichaje, tt.hora_inicio, tt.hora_fin, tt.horas,
                 ${marcasCiclo(opciones.conRegistro)} AS marcas_ciclo
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.active = 1 AND a.fk_user IN (${lista(ids)})
            AND a.fecha BETWEEN ${inicio} AND ${fin} AND tt.es_laborable = 1
            AND ${
              opciones.conHorario
                ? sql`tt.hora_inicio IS NOT NULL AND tt.hora_fin IS NOT NULL`
                : sql`tt.horas > 0`
            }
          ORDER BY a.fk_user, a.fecha, a.rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      confirmadoSinFichaje: entero(f.confirmado_sin_fichaje) !== 0,
      horaInicio: texto(f.hora_inicio),
      horaFin: texto(f.hora_fin),
      horas: texto(f.horas) ?? '0',
      marcas: entero(f.marcas_ciclo),
    }));
  }

  /** Confirmaciones de exceso de esas semanas, con quién confirmó. */
  async confirmacionesExceso(
    ej: LegacyEjecutor,
    ids: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<ConfirmacionExceso[]> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT e.fk_user, e.semana_inicio, e.horas, e.horas_calculadas, e.nota, e.fecha_confirmo,
                 u.firstname, u.lastname
          FROM ${t('nomina_turnos_exceso_semana')} e
          LEFT JOIN ${t('user')} u ON u.rowid = e.fk_user_confirmo
          WHERE e.fk_user IN (${lista(ids)}) AND e.semana_inicio BETWEEN ${desde} AND ${hasta}`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      semana: fecha(f.semana_inicio),
      horas: texto(f.horas) ?? '0',
      horasCalculadas: texto(f.horas_calculadas) ?? '0',
      nota: texto(f.nota),
      usuario: `${texto(f.firstname) ?? ''} ${texto(f.lastname) ?? ''}`.trim(),
      fecha: texto(f.fecha_confirmo),
    }));
  }

  /** Exceso confirmado con horas > 0 de semanas que empiezan entre desde y hasta. */
  async excesosConHoras(
    ej: LegacyEjecutor,
    ids: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<ExcesoGuardado[]> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, semana_inicio, horas, horas_calculadas, detalle, nota
          FROM ${t('nomina_turnos_exceso_semana')}
          WHERE fk_user IN (${lista(ids)}) AND horas > 0
            AND semana_inicio BETWEEN ${desde} AND ${hasta}
          ORDER BY fk_user, semana_inicio`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      semana: fecha(f.semana_inicio),
      horas: texto(f.horas) ?? '0',
      horasCalculadas: texto(f.horas_calculadas) ?? '0',
      detalle: texto(f.detalle),
      nota: texto(f.nota),
    }));
  }

  /** Detalle guardado del exceso de esa semana, bloqueado. */
  async detalleExceso(tx: LegacyEjecutor, idUsuario: number, semana: string) {
    const [f] = await this.filas(
      tx,
      sql`SELECT detalle FROM ${t('nomina_turnos_exceso_semana')}
          WHERE fk_user = ${idUsuario} AND semana_inicio = ${semana} FOR UPDATE`,
    );
    return f ? { detalle: texto(f.detalle) } : null;
  }

  async guardarExceso(
    tx: LegacyEjecutor,
    e: {
      idUsuario: number;
      semana: string;
      calculadas: string;
      horas: string;
      detalle: string;
      nota: string | null;
      idActor: number;
      ahora: string;
    },
  ): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('nomina_turnos_exceso_semana')}
            (fk_user, semana_inicio, horas_calculadas, horas, detalle, nota, fk_user_confirmo,
             fecha_confirmo)
          VALUES (${e.idUsuario}, ${e.semana}, ${e.calculadas}, ${e.horas}, ${e.detalle}, ${e.nota},
                  ${e.idActor}, ${e.ahora})
          ON DUPLICATE KEY UPDATE horas_calculadas = VALUES(horas_calculadas),
            horas = VALUES(horas), detalle = VALUES(detalle), nota = VALUES(nota),
            fk_user_confirmo = VALUES(fk_user_confirmo), fecha_confirmo = VALUES(fecha_confirmo)`,
    );
  }

  /** Horas manuales registradas en el rango, con su concepto y el día de descanso pactado. */
  async horasManuales(
    ej: LegacyEjecutor,
    ids: readonly number[],
    inicio: string,
    fin: string,
  ): Promise<DiaManual[]> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT a.fk_user, a.fecha, a.horas_manual_inicio, a.horas_manual_fin, tt.codigo,
                 tt.es_laborable, tt.horas, tt.hora_inicio, tt.hora_fin, e.dia_descanso
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          LEFT JOIN ${t('user_extrafields')} e ON e.fk_object = a.fk_user
          WHERE a.active = 1 AND a.fk_user IN (${lista(ids)})
            AND a.fecha BETWEEN ${inicio} AND ${fin}
            AND a.horas_manual_inicio IS NOT NULL AND a.horas_manual_fin IS NOT NULL
          ORDER BY a.fk_user, a.fecha, a.rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      manualInicio: texto(f.horas_manual_inicio) ?? '00:00:00',
      manualFin: texto(f.horas_manual_fin) ?? '00:00:00',
      codigo: texto(f.codigo) ?? '',
      esLaborable: entero(f.es_laborable) !== 0,
      horas: texto(f.horas) ?? '0',
      horaInicio: texto(f.hora_inicio),
      horaFin: texto(f.hora_fin),
      diaDescanso: enteroONulo(f.dia_descanso),
    }));
  }

  /**
   * Horas extra aprobadas de integrostime en el rango. `conHoras`: solo las que tienen horas
   * aprobadas (lo que se paga); si no, todas (para descontar de las manuales).
   */
  async extraAprobadas(
    ej: LegacyEjecutor,
    ids: readonly number[],
    inicio: string,
    fin: string,
    conHoras: boolean,
  ): Promise<ExtraAprobada[]> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, fecha, hora_desde, hora_hasta, horas_aprobadas
          FROM ${t('integrostime_horas_extra')}
          WHERE estado = 'aprobado' AND status = 1 AND fk_user IN (${lista(ids)})
            AND fecha BETWEEN ${inicio} AND ${fin}
            ${conHoras ? sql`AND horas_aprobadas IS NOT NULL AND horas_aprobadas > 0` : sql``}
          ORDER BY rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      desde: texto(f.hora_desde) ?? '00:00:00',
      hasta: texto(f.hora_hasta) ?? '00:00:00',
      horas: texto(f.horas_aprobadas) ?? '0',
    }));
  }

  /** Solicitudes pendientes o aprobadas del empleado en esos días (horasTurnosSolicitudesCruzadas). */
  async solicitudesExtra(
    ej: LegacyEjecutor,
    idUsuario: number,
    dias: string[],
  ): Promise<Array<{ fecha: string; desde: string; hasta: string; estado: string }>> {
    const r = await this.filas(
      ej,
      sql`SELECT fecha, hora_desde, hora_hasta, estado FROM ${t('integrostime_horas_extra')}
          WHERE fk_user = ${idUsuario} AND status = 1 AND estado IN ('pendiente', 'aprobado')
            AND fecha IN (${sql.join(
              dias.map((d) => sql`${d}`),
              sql`, `,
            )})
          ORDER BY rowid`,
    );
    return r.map((f) => ({
      fecha: fecha(f.fecha),
      desde: texto(f.hora_desde) ?? '00:00:00',
      hasta: texto(f.hora_hasta) ?? '00:00:00',
      estado: texto(f.estado) ?? '',
    }));
  }

  // ── Marcaciones de integrostime ─────────────────────────────────────────────────────────

  /** Asignaciones activas del rango con su concepto (getInformeFichajeVsTurnos). */
  async asignacionesInforme(
    ej: LegacyEjecutor,
    inicio: string,
    fin: string,
  ): Promise<
    Array<{
      idUsuario: number;
      fecha: string;
      codigo: string;
      color: string;
      descripcion: string;
      esLaborable: boolean;
    }>
  > {
    const r = await this.filas(
      ej,
      sql`SELECT a.fk_user, a.fecha, tt.codigo, tt.color, tt.descripcion, tt.es_laborable
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} tt ON tt.rowid = a.fk_turno_tipo
          WHERE a.active = 1 AND a.fecha BETWEEN ${inicio} AND ${fin}
          ORDER BY a.fk_user, a.fecha, a.rowid`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      fecha: fecha(f.fecha),
      codigo: texto(f.codigo) ?? '',
      color: texto(f.color) ?? '',
      descripcion: texto(f.descripcion) ?? '',
      esLaborable: entero(f.es_laborable) !== 0,
    }));
  }

  /** Marcaciones válidas (status 1) de esos empleados entre dos días, en orden. */
  async marcas(
    ej: LegacyEjecutor,
    ids: readonly number[],
    desde: string,
    hasta: string,
  ): Promise<Marca[]> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT fk_user, tipo, fecha_hora, origen, observaciones
          FROM ${t('integrostime_registro')}
          WHERE status = 1 AND fk_user IN (${lista(ids)})
            AND fecha_hora >= ${desde} AND fecha_hora < ${hasta} + INTERVAL 1 DAY
          ORDER BY fecha_hora ASC, rowid ASC`,
    );
    return r.map((f) => ({
      idUsuario: entero(f.fk_user),
      tipo: entero(f.tipo),
      fechaHora: texto(f.fecha_hora) ?? '',
      origen: texto(f.origen),
      observaciones: texto(f.observaciones),
    }));
  }
}

function origenDe(f: Fila): Record<ColumnaNovedad, number | null> {
  return {
    fk_vacacion: enteroONulo(f.fk_vacacion) || null,
    fk_incapacidad: enteroONulo(f.fk_incapacidad) || null,
    fk_licencia: enteroONulo(f.fk_licencia) || null,
    fk_inasistencia: enteroONulo(f.fk_inasistencia) || null,
  };
}
