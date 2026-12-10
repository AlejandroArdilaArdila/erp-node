import { Inject, Injectable } from '@nestjs/common';
import {
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  type LegacyTx,
  PREFIJO_LEGADO,
} from '@erp/database';
import { sql } from 'drizzle-orm';
import type { MarcaTiempo } from './calculo-tiempo.js';
import type { ConceptoTurnoDia, HorarioTipo, TipoMarcacionReglas } from './reglas-marcacion.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const fechaTexto = (v: unknown): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 19).replace('T', ' ');
  return texto(v);
};
const lista = (valores: readonly (string | number)[]) =>
  sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );

/** Marcación vigente de un día, para la línea de tiempo. */
export interface MarcaDia {
  id: number;
  tipo: number;
  fechaHora: string;
  observaciones: string | null;
  alerta: boolean;
  motivoAlerta: string | null;
}

/** Fila reservada por "¿Emergencia?" (fecha_hora NULL), esperando la próxima lectura. */
export interface MarcaReservada {
  id: number;
  tipo: number;
  observaciones: string | null;
  sinRestriccion: boolean;
  motivoExcepcion: string | null;
}

export interface ConceptoSeleccionable {
  id: number;
  codigo: string;
  descripcion: string;
  horaInicio: string | null;
  horaFin: string | null;
}

/** Datos de una marcación nueva. */
export interface MarcaNueva {
  idUsuario: number;
  tipo: number;
  fechaHora: string;
  ip: string;
  observaciones: string;
  alerta: boolean;
  motivoAlerta: string;
  origen: string;
}

/** Datos de un intento (exitoso o rechazado) para la auditoría. */
export interface IntentoNuevo {
  idUsuario: number;
  tipo: number | null;
  fechaHora: string;
  exitoso: boolean;
  motivo: string | null;
  idRegistro: number | null;
  origen: string;
  ip: string;
}

const COLUMNAS_CONCEPTO = sql.raw(`t.rowid, t.codigo, t.descripcion, t.hora_inicio, t.hora_fin,
  t.color, t.aplica_almuerzo, t.hora_inicio_almuerzo, t.duracion_almuerzo_min, t.aplica_break,
  t.hora_inicio_break, t.duracion_break_min`);

const aConcepto = (f: Fila): ConceptoTurnoDia => ({
  id: n(f.rowid),
  codigo: texto(f.codigo) ?? '',
  descripcion: texto(f.descripcion) ?? '',
  horaInicio: texto(f.hora_inicio),
  horaFin: texto(f.hora_fin),
  color: texto(f.color),
  aplicaAlmuerzo: n(f.aplica_almuerzo) === 1,
  horaInicioAlmuerzo: texto(f.hora_inicio_almuerzo),
  duracionAlmuerzoMin: n(f.duracion_almuerzo_min),
  aplicaBreak: n(f.aplica_break) === 1,
  horaInicioBreak: texto(f.hora_inicio_break),
  duracionBreakMin: n(f.duracion_break_min),
});

/**
 * Datos de "Mi jornada" (custom/integrostime/index.php y la API /integrostime: marcar,
 * excepcion, estado). Las lecturas por día usan rangos de fecha_hora, no DATE(fecha_hora).
 */
@Injectable()
export class MiJornadaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  /** `ej` null: fuera de una transacción. */
  private async filas(
    ej: LegacyEjecutor | null,
    consulta: ReturnType<typeof sql>,
  ): Promise<Fila[]> {
    const [r] = await (ej ?? this.db).execute(consulta);
    return r as unknown as Fila[];
  }

  /** Tipos de marcación activos, en orden. */
  async tipos(): Promise<TipoMarcacionReglas[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT rowid, codigo, descripcion, orden, visible, hora, tolerancia_min,
                 tolerancia_operador, es_salida, tolerancia_marcacion_min, color, icono
          FROM ${t('integrostime_tipo_marcacion')}
          WHERE status = 1 ORDER BY orden, rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      codigo: texto(f.codigo) ?? '',
      descripcion: texto(f.descripcion) ?? '',
      orden: n(f.orden),
      visible: n(f.visible) === 1,
      hora: texto(f.hora),
      toleranciaMin: n(f.tolerancia_min),
      toleranciaOperador: texto(f.tolerancia_operador) ?? '>=',
      esSalida: n(f.es_salida) === 1,
      toleranciaMarcacionMin: n(f.tolerancia_marcacion_min),
      color: texto(f.color) ?? '#1565c0',
      icono: texto(f.icono) ?? '',
    }));
  }

  /** Código del último tipo de `codigos` marcado ese día, o null. */
  async ultimoCodigoDelDia(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    fecha: string,
    codigos: readonly string[],
  ): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT tm.codigo FROM ${t('integrostime_registro')} r
          INNER JOIN ${t('integrostime_tipo_marcacion')} tm ON tm.rowid = r.tipo
          WHERE r.fk_user = ${idUsuario} AND r.status = 1
            AND r.fecha_hora >= ${fecha} AND r.fecha_hora < ${fecha} + INTERVAL 1 DAY
            AND tm.codigo IN (${lista(codigos)})
          ORDER BY r.fecha_hora DESC, r.rowid DESC LIMIT 1`,
    );
    return f ? texto(f.codigo) : null;
  }

  /** Fecha y hora de la última marcación del día (de cualquier tipo), o null. */
  async ultimaFechaHoraDelDia(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    fecha: string,
  ): Promise<string | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT fecha_hora FROM ${t('integrostime_registro')}
          WHERE fk_user = ${idUsuario} AND status = 1
            AND fecha_hora >= ${fecha} AND fecha_hora < ${fecha} + INTERVAL 1 DAY
          ORDER BY fecha_hora DESC LIMIT 1`,
    );
    return f ? fechaTexto(f.fecha_hora) : null;
  }

  /** Marcaciones vigentes del día, en orden. */
  async marcasDelDia(idUsuario: number, fecha: string): Promise<MarcaDia[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT rowid, tipo, fecha_hora, observaciones, alerta, motivo_alerta
          FROM ${t('integrostime_registro')}
          WHERE fk_user = ${idUsuario} AND status = 1
            AND fecha_hora >= ${fecha} AND fecha_hora < ${fecha} + INTERVAL 1 DAY
          ORDER BY fecha_hora, rowid`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      tipo: n(f.tipo),
      fechaHora: fechaTexto(f.fecha_hora) ?? '',
      observaciones: texto(f.observaciones),
      alerta: n(f.alerta) === 1,
      motivoAlerta: texto(f.motivo_alerta),
    }));
  }

  /** Marcas vigentes de un rango (resúmenes de la semana y del mes). */
  async marcasDelRango(idUsuario: number, desde: string, hasta: string): Promise<MarcaTiempo[]> {
    const r = await this.filas(
      this.db,
      sql`SELECT tipo, fecha_hora FROM ${t('integrostime_registro')}
          WHERE fk_user = ${idUsuario} AND status = 1 AND fecha_hora IS NOT NULL
            AND fecha_hora >= ${desde} AND fecha_hora < ${hasta} + INTERVAL 1 DAY
          ORDER BY fecha_hora, rowid`,
    );
    return r.map((f) => ({
      idUsuario,
      tipo: n(f.tipo),
      fechaHora: fechaTexto(f.fecha_hora) ?? '',
    }));
  }

  /** La fila reservada más reciente, o null. En una transacción, la bloquea. */
  async reservada(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    bloquear = false,
  ): Promise<MarcaReservada | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT rowid, tipo, observaciones, sin_restriccion, motivo_excepcion
          FROM ${t('integrostime_registro')}
          WHERE fk_user = ${idUsuario} AND fecha_hora IS NULL AND status = 1
          ORDER BY date_creation DESC, rowid DESC LIMIT 1 ${bloquear ? sql`FOR UPDATE` : sql``}`,
    );
    if (!f) return null;
    return {
      id: n(f.rowid),
      tipo: n(f.tipo),
      observaciones: texto(f.observaciones),
      sinRestriccion: n(f.sin_restriccion) === 1,
      motivoExcepcion: texto(f.motivo_excepcion),
    };
  }

  /** Rotativo (es_rotativo) y rol de nómina del empleado. */
  async datosEmpleado(
    ej: LegacyEjecutor | null,
    idUsuario: number,
  ): Promise<{ rotativo: boolean; rol: number; email: string | null; nombre: string }> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ue.es_rotativo, ue.rol_nomina, u.email, u.firstname, u.lastname
          FROM ${t('user')} u
          LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
          WHERE u.rowid = ${idUsuario} LIMIT 1`,
    );
    return {
      rotativo: n(f?.es_rotativo) !== 0,
      rol: Math.trunc(n(f?.rol_nomina)) || 0,
      email: texto(f?.email),
      nombre: [texto(f?.firstname), texto(f?.lastname)].filter(Boolean).join(' ').trim(),
    };
  }

  /** ¿Marca por el lector (mapeado y sincronizado)? Entonces no marca en la web. */
  async marcaPorLector(idUsuario: number): Promise<boolean> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT sincronizado FROM ${t('integrostime_dispositivo_empleado')}
          WHERE fk_user = ${idUsuario} AND status = 1 LIMIT 1`,
    );
    return n(f?.sincronizado) !== 0;
  }

  /** Concepto de Turnos ya planificado para el rotativo en esa fecha, o null. */
  async conceptoPlanificado(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    fecha: string,
  ): Promise<ConceptoTurnoDia | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS_CONCEPTO}
          FROM ${t('nomina_turnos_asignacion')} a
          INNER JOIN ${t('nomina_turnos_tipo')} t ON t.rowid = a.fk_turno_tipo
          WHERE a.fk_user = ${idUsuario} AND a.fecha = ${fecha} AND a.active = 1
          ORDER BY a.rowid LIMIT 1`,
    );
    return f ? aConcepto(f) : null;
  }

  /**
   * Conceptos laborables que puede elegir (getConceptosSeleccionables): los generales y los de
   * su rol; si un código está en los dos, gana el del rol. Ordenados por código.
   */
  async conceptosSeleccionables(
    ej: LegacyEjecutor | null,
    rol: number,
  ): Promise<(ConceptoTurnoDia & ConceptoSeleccionable)[]> {
    const r = await this.filas(
      ej,
      sql`SELECT ${COLUMNAS_CONCEPTO}, t.fk_rol
          FROM ${t('nomina_turnos_tipo')} t
          WHERE t.es_laborable = 1 AND t.active = 1 AND t.codigo NOT IN ('V', 'I', 'L', 'X')
            AND (t.fk_rol IS NULL ${rol > 0 ? sql`OR t.fk_rol = ${rol}` : sql``})
          ORDER BY t.fk_rol IS NOT NULL, t.rowid`,
    );
    const porCodigo = new Map<string, ConceptoTurnoDia>();
    for (const f of r) porCodigo.set(texto(f.codigo) ?? '', aConcepto(f));
    return [...porCodigo.values()].sort((a, b) =>
      a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0,
    );
  }

  /** ¿Existe la tabla? (las de integrosac no están en todas las instalaciones). */
  async tablaExiste(nombre: string): Promise<boolean> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS n FROM information_schema.tables
          WHERE table_schema = DATABASE() AND table_name = ${`${PREFIJO_LEGADO}${nombre}`}`,
    );
    return n(f?.n) > 0;
  }

  /**
   * Horario del tipo en ese día de la semana según el perfil de horario de integrosac de la
   * jornada activa (llx_iac_schedule_*), o null. Solo si esas tablas existen.
   */
  async horarioDePerfil(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    tipo: number,
    diaSemana: number,
  ): Promise<HorarioTipo | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT m.hora, m.tolerancia_min, tm.tolerancia_operador, tm.es_salida,
                 m.tolerancia_marcacion_min
          FROM ${t('nomina_jornada')} j
          INNER JOIN ${t('iac_schedule_segment')} s ON s.fk_profile = j.fk_iac_profile
          INNER JOIN ${t('iac_schedule_marcacion')} m ON m.fk_segment = s.rowid
          INNER JOIN ${t('integrostime_tipo_marcacion')} tm ON tm.rowid = m.fk_tipo_marcacion
          WHERE j.fk_user = ${idUsuario} AND j.active = 1 AND s.day_of_week = ${diaSemana}
            AND m.fk_tipo_marcacion = ${tipo}
          LIMIT 1`,
    );
    const hora = texto(f?.hora);
    if (!f || !hora) return null;
    return {
      hora: hora.length === 5 ? `${hora}:00` : hora,
      toleranciaMin: n(f.tolerancia_min),
      toleranciaOperador: texto(f.tolerancia_operador) ?? '>=',
      esSalida: n(f.es_salida) === 1,
      toleranciaMarcacionMin: n(f.tolerancia_marcacion_min),
    };
  }

  /** ¿El perfil de horario de la jornada activa tiene marcaciones de esos tipos? (aplicaBreak) */
  async perfilTieneTipos(idUsuario: number, tipos: readonly number[]): Promise<boolean> {
    if (tipos.length === 0) return false;
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS n
          FROM ${t('nomina_jornada')} j
          INNER JOIN ${t('iac_schedule_segment')} s ON s.fk_profile = j.fk_iac_profile
          INNER JOIN ${t('iac_schedule_marcacion')} m ON m.fk_segment = s.rowid
          WHERE j.fk_user = ${idUsuario} AND j.active = 1
            AND m.fk_tipo_marcacion IN (${lista(tipos)})`,
    );
    return n(f?.n) > 0;
  }

  async insertarMarca(tx: LegacyTx, m: MarcaNueva): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integrostime_registro')}
            (fk_user, tipo, fecha_hora, ip, observaciones, alerta, motivo_alerta, origen,
             device_event_no, verify_mode, status, date_creation, fk_user_creat, tms)
          VALUES (${m.idUsuario}, ${m.tipo}, ${m.fechaHora}, ${m.ip}, ${m.observaciones},
                  ${m.alerta ? 1 : 0}, ${m.motivoAlerta}, ${m.origen}, NULL, NULL, 1,
                  ${m.fechaHora}, ${m.idUsuario}, ${m.fechaHora})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Completa la fila reservada con la hora real (completarMarcacionReservada). */
  async completarReservada(
    tx: LegacyTx,
    id: number,
    m: Omit<MarcaNueva, 'idUsuario' | 'tipo'>,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integrostime_registro')}
          SET fecha_hora = ${m.fechaHora}, ip = ${m.ip}, observaciones = ${m.observaciones},
              alerta = ${m.alerta ? 1 : 0}, motivo_alerta = ${m.motivoAlerta}, origen = ${m.origen},
              device_event_no = NULL, verify_mode = NULL, tms = ${m.fechaHora}
          WHERE rowid = ${id} AND fecha_hora IS NULL`,
    );
  }

  /** Reserva una marcación de "¿Emergencia?" (fecha_hora NULL, sin restricción). */
  async reservar(
    tx: LegacyTx,
    a: { idUsuario: number; tipo: number; motivo: string; ahora: string },
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('integrostime_registro')}
            (fk_user, tipo, fecha_hora, sin_restriccion, motivo_excepcion, fecha_excepcion, status,
             date_creation, fk_user_creat, tms)
          VALUES (${a.idUsuario}, ${a.tipo}, NULL, 1, ${a.motivo}, ${a.ahora}, 1, ${a.ahora},
                  ${a.idUsuario}, ${a.ahora})`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  /** Cambia las observaciones de una marcación (comentario del turno elegido). */
  async cambiarObservaciones(tx: LegacyTx, id: number, observaciones: string): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('integrostime_registro')} SET observaciones = ${observaciones}
          WHERE rowid = ${id}`,
    );
  }

  async insertarIntento(ej: LegacyEjecutor, i: IntentoNuevo): Promise<void> {
    await ej.execute(
      sql`INSERT INTO ${t('integrostime_registro_intento')}
            (fk_user, tipo, fecha_hora, exitoso, motivo_rechazo, fk_registro, origen,
             device_event_no, ip, date_creation)
          VALUES (${i.idUsuario}, ${i.tipo}, ${i.fechaHora}, ${i.exitoso ? 1 : 0},
                  ${i.motivo === null ? null : i.motivo.slice(0, 255)}, ${i.idRegistro}, ${i.origen},
                  NULL, ${i.ip}, ${i.fechaHora})`,
    );
  }
}
