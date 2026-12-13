import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import type { DiaTurno, ExtraAprobada } from './recargos.js';
import type { DiaManual } from './horas-manuales.reglas.js';
import type { ConfirmacionExceso, ExcesoGuardado } from './exceso-semanal.reglas.js';
import { type Periodo, type Marca } from './turnos.tipos.js';
import { type Fila, t, lista, fecha, marcasCiclo } from './turnos.sql.js';

/**
 * Período de turnos (llx_nomina_turnos_periodo), exceso semanal confirmado
 * (llx_nomina_turnos_exceso_semana) y lo que se le pasa a la liquidación: turnos laborables, horas
 * manuales y extra aprobadas, y las marcas de integrostime (llx_integrostime_registro / _horas_extra).
 */
@Injectable()
export class TurnosPeriodoRepositorio {
  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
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
