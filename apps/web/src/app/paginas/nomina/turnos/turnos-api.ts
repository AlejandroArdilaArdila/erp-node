import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { BASE } from '../comun/api-comun';

/** Rol de nómina para turnos (web/nomina/turnos/roles). */
export interface RolTurnos {
  id: number;
  codigo: string;
  descripcion: string;
}

/** Concepto de turno (web/nomina/turnos/list-conceptos); horas como texto decimal. */
export interface ConceptoTurno {
  id: number;
  fk_rol: number | null;
  codigo: string;
  horas: string;
  hora_inicio: string | null;
  hora_fin: string | null;
  aplica_almuerzo: boolean;
  hora_inicio_almuerzo: string | null;
  duracion_almuerzo_min: number | null;
  aplica_break: boolean;
  hora_inicio_break: string | null;
  duracion_break_min: number | null;
  es_laborable: boolean;
  descripcion: string | null;
  color: string | null;
  tambien_en: Array<{ rol_descripcion: string; horas: string }>;
}

/** Lo que se manda al crear o cambiar un concepto de turno. */
export interface DatosConceptoTurno {
  fk_rol?: number | null;
  codigo: string;
  horas: string;
  hora_inicio: string | null;
  hora_fin: string | null;
  aplica_almuerzo: boolean;
  hora_inicio_almuerzo: string | null;
  duracion_almuerzo_min: number | null;
  aplica_break: boolean;
  hora_inicio_break: string | null;
  duracion_break_min: number | null;
  es_laborable: boolean;
  descripcion: string;
  color: string;
}

/** Día del cuadro de turnos (tipo_dia: normal, domingo, festivo o domingo_festivo). */
export interface DiaTurnos {
  fecha: string;
  dow: string;
  tipo_dia: string;
  festivo_nombre: string | null;
}

/** Turno asignado a un empleado en un día (horas como texto decimal). */
export interface AsignacionTurno {
  id: number;
  fk_user: number;
  fecha: string;
  fk_turno_tipo: number;
  codigo: string;
  color: string | null;
  horas: string;
  hora_inicio: string | null;
  hora_fin: string | null;
  horas_manual: string | null;
  horas_manual_inicio: string | null;
  horas_manual_fin: string | null;
  es_laborable: boolean;
  descripcion: string | null;
  sin_soporte: boolean;
  /** Viene de una novedad (vacación, incapacidad, licencia o inasistencia): no se edita aquí. */
  bloqueada: boolean;
  comentario_fichaje: string | null;
  fichado: boolean;
  confirmado_sin_fichaje: boolean;
}

/** Semana que pasa del límite de horas (o ya confirmada), en el cuadro. */
export interface ExcesoSemanaTurnos {
  semana_inicio: string;
  semana_fin: string;
  programadas: string;
  trabajadas: string;
  exceso: string;
  diasNoCuentan: Array<{ fecha: string; motivo: string }>;
  confirmado: {
    horas: string;
    horas_calculadas: string;
    nota: string | null;
    usuario: string;
    fecha: string | null;
  } | null;
  /** El exceso calculado cambió después de confirmarlo: hay que volver a confirmar. */
  cambio: boolean;
}

/** Exceso semanal de un empleado con los días trabajados (web/nomina/turnos/exceso-semana). */
export interface ExcesoEmpleadoTurnos {
  limite: number;
  semanas: Array<
    ExcesoSemanaTurnos & {
      dias: Array<{ fecha: string; horas: string; hora_inicio: string; hora_fin: string }>;
    }
  >;
}

/** Turno asignado contra la marcación real de un día (web/nomina/turnos/informe-fichaje). */
export interface FilaFichajeTurnos {
  fk_user: number;
  empleado: string;
  fecha: string;
  turno_codigo: string;
  turno_color: string | null;
  turno_desc: string | null;
  es_laborable: number;
  entrada: string | null;
  salida: string | null;
  horas_reales: string | null;
  /** 1 fichó como se esperaba; 0 no (o fichó un día no laborable); null no aplica. */
  coincide: number | null;
}

/** Marcación de integrostime de un día (web/nomina/turnos/marcaciones-dia). */
export interface MarcacionTurnos {
  tipo: number;
  tipo_label: string;
  fecha_hora: string;
  origen: string | null;
  observaciones: string | null;
}

/** El período del cuadro de turnos (web/nomina/turnos/abrir-periodo). */
export interface PeriodoTurnos {
  tipo_nomina: number;
  anio: number;
  mes: number;
  subperiodo: number | null;
  periodo_inicio: string;
  periodo_fin: string;
  vinculado: boolean;
  dias: DiaTurnos[];
  empleados: Array<{
    id: number;
    nombre: string;
    fk_rol: number | null;
    rol_descripcion: string | null;
  }>;
  asignaciones: AsignacionTurno[];
  limite_horas_semanal: number;
  excesos_semana: Record<string, ExcesoSemanaTurnos[]>;
}

/** Semana de lunes a domingo de un mes (web/nomina/turnos/semanas-mes). */
export interface SemanaMesTurnos {
  numero: number;
  inicio: string;
  fin: string;
  label: string;
}

/** Cambio de una casilla del cuadro (web/nomina/turnos/historial-celda). */
export interface CambioCeldaTurno {
  accion: number;
  accion_label: string;
  codigo_anterior: string | null;
  codigo_nuevo: string | null;
  usuario: string | null;
  fecha_hora: string;
}

/** Solicitud de horas extra que se cruza con las horas manuales de un día. */
export interface CruceHorasExtra {
  fecha: string;
  hora_desde: string;
  hora_hasta: string;
  estado: string;
}

/** Llamadas a la API de nómina: turnos (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaTurnosApi {
  private readonly http = inject(HttpClient);


  // Turnos rotativos: conceptos
  rolesTurnos(): Promise<RolTurnos[]> {
    return firstValueFrom(this.http.get<RolTurnos[]>(`${BASE}/turnos/roles`));
  }

  conceptosTurno(idRol: number | null): Promise<ConceptoTurno[]> {
    return firstValueFrom(
      this.http.post<ConceptoTurno[]>(`${BASE}/turnos/list-conceptos`, { fk_rol: idRol }),
    );
  }

  crearConceptoTurno(d: DatosConceptoTurno): Promise<{ id: number }> {
    return firstValueFrom(this.http.post<{ id: number }>(`${BASE}/turnos/add-concepto`, d));
  }

  cambiarConceptoTurno(id: number, d: DatosConceptoTurno): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/update-concepto`, { ...d, id }),
    );
  }

  bajaConceptoTurno(id: number): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/delete-concepto`, { id }),
    );
  }

  // Turnos rotativos: cuadro del período
  semanasMesTurnos(anio: number, mes: number): Promise<SemanaMesTurnos[]> {
    return firstValueFrom(
      this.http.post<SemanaMesTurnos[]>(`${BASE}/turnos/semanas-mes`, { anio, mes }),
    );
  }

  /** Sin año ni mes abre el período actual. Con permiso de edición lo crea y completa F y novedades. */
  abrirPeriodoTurnos(p?: {
    anio: number;
    mes: number;
    subperiodo: number | null;
  }): Promise<PeriodoTurnos> {
    return firstValueFrom(this.http.post<PeriodoTurnos>(`${BASE}/turnos/abrir-periodo`, p ?? {}));
  }

  guardarTurno(idUsuario: number, fecha: string, idConcepto: number): Promise<{ id: number }> {
    return firstValueFrom(
      this.http.post<{ id: number }>(`${BASE}/turnos/guardar-asignacion`, {
        fk_user: idUsuario,
        fecha,
        fk_turno_tipo: idConcepto,
      }),
    );
  }

  quitarTurno(id: number): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/eliminar-asignacion`, { id }),
    );
  }

  historialCeldaTurno(idUsuario: number, fecha: string): Promise<CambioCeldaTurno[]> {
    return firstValueFrom(
      this.http.post<CambioCeldaTurno[]>(`${BASE}/turnos/historial-celda`, {
        fk_user: idUsuario,
        fecha,
      }),
    );
  }

  /** Sin horas (las dos vacías) quita las horas manuales del día. */
  horasManualesTurno(
    idUsuario: number,
    fecha: string,
    inicio: string,
    fin: string,
  ): Promise<{ success: true; cruces: CruceHorasExtra[] }> {
    return firstValueFrom(
      this.http.post<{ success: true; cruces: CruceHorasExtra[] }>(
        `${BASE}/turnos/actualizar-horas-manual`,
        { fk_user: idUsuario, fecha, hora_inicio: inicio, hora_fin: fin },
      ),
    );
  }

  vincularPeriodoTurnos(inicio: string, fin: string): Promise<{ vinculado: boolean }> {
    return firstValueFrom(
      this.http.post<{ vinculado: boolean }>(`${BASE}/turnos/toggle-vinculo`, {
        periodo_inicio: inicio,
        periodo_fin: fin,
      }),
    );
  }

  /** Quita los turnos del período (de un rol, o de todos con null) y vuelve a generar F y novedades. */
  limpiarPeriodoTurnos(
    inicio: string,
    fin: string,
    idRol: number | null,
  ): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/limpiar-periodo`, {
        periodo_inicio: inicio,
        periodo_fin: fin,
        fk_rol: idRol,
      }),
    );
  }

  // Turnos rotativos: fichaje y exceso semanal
  informeFichajeTurnos(inicio: string, fin: string): Promise<FilaFichajeTurnos[]> {
    return firstValueFrom(
      this.http.post<FilaFichajeTurnos[]>(`${BASE}/turnos/informe-fichaje`, { inicio, fin }),
    );
  }

  marcacionesDiaTurnos(idUsuario: number, fecha: string): Promise<MarcacionTurnos[]> {
    return firstValueFrom(
      this.http.post<MarcacionTurnos[]>(`${BASE}/turnos/marcaciones-dia`, {
        fk_user: idUsuario,
        fecha,
      }),
    );
  }

  /** El coordinador confirma que un día laborable sin marcación sí se trabajó. */
  confirmarSinFichajeTurno(id: number): Promise<{ status: 'ok' }> {
    return firstValueFrom(
      this.http.post<{ status: 'ok' }>(`${BASE}/turnos/confirmar-sin-fichaje`, { id }),
    );
  }

  excesoSemanaTurnos(
    idUsuario: number,
    inicio: string,
    fin: string,
  ): Promise<ExcesoEmpleadoTurnos> {
    return firstValueFrom(
      this.http.post<ExcesoEmpleadoTurnos>(`${BASE}/turnos/exceso-semana`, {
        fk_user: idUsuario,
        inicio,
        fin,
      }),
    );
  }

  /** Cuántas horas del exceso de la semana se pagan como extra (0: ninguna, queda registrado). */
  confirmarExcesoSemanaTurno(
    idUsuario: number,
    semana: string,
    horas: string,
    nota: string,
  ): Promise<{ success: true }> {
    return firstValueFrom(
      this.http.post<{ success: true }>(`${BASE}/turnos/confirmar-exceso-semana`, {
        fk_user: idUsuario,
        semana_inicio: semana,
        horas,
        nota,
      }),
    );
  }
}
