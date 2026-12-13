import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import {
  type Asignacion,
  type ColumnaNovedad,
  type EntradaLog,
  NOVEDADES,
  type RangoNovedad,
} from './turnos.tipos.js';
import { type Fila, t, lista, fichado, fecha, origenDe } from './turnos.sql.js';

/**
 * Asignaciones de turnos por empleado y día (llx_nomina_turnos_asignacion, baja lógica, con su
 * historial en _log) y las novedades que las pintan (vacaciones, incapacidades, licencias e
 * inasistencias, solo para leer).
 */
@Injectable()
export class TurnosAsignacionRepositorio {
  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return Number((r as unknown as { insertId: number }).insertId);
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
}
