import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

const BASE = '/api/web/nomina/libro-vacaciones';

/** Permiso del ERP clásico: ver todas, registrar por otro, aprobar, sugerir y rechazar. */
export const PERMISO_APROBAR_VACACIONES = 'nomina.vacaciones.aprobar';

export type EstadoSolicitud =
  | 'pendiente'
  | 'sugerida'
  | 'aprobada'
  | 'rechazada'
  | 'cancelada'
  | 'liquidada';

export interface CruceCentro {
  nombre: string;
  inicio: string;
  fin: string;
  estado: string;
}

/** Solicitud como la devuelve la API (mismos campos del ERP clásico). */
export interface SolicitudVacaciones {
  id: number;
  ref: string;
  fk_user: number;
  empleado: string;
  cedula: string;
  centro_costo: string;
  fecha_inicio: string;
  dias: number;
  fecha_fin: string;
  fecha_regreso: string | null;
  comentario: string;
  estado: EstadoSolicitud;
  estado_label: string;
  sugerida_inicio: string | null;
  sugerida_dias: number | null;
  sugerida_fin: string | null;
  sugerida_regreso: string | null;
  aprobador: string;
  date_decision: string | null;
  comentario_aprobador: string;
  creador: string;
  por_otro: boolean;
  date_creation: string | null;
  fk_vacacion: number | null;
  cruces?: CruceCentro[];
}

export interface SaldoLibro {
  causados: number;
  tomados: number;
  comprometidos: number;
  disponibles: number;
}

export interface ContextoLibro {
  empleado: {
    id: number;
    nombre: string;
    cedula: string;
    fecha_ingreso: string;
    centro_costo: string;
    semana_habil: number | null;
    dia_descanso: number | null;
  } | null;
  saldo: SaldoLibro | null;
  solicitudes: SolicitudVacaciones[];
}

export interface CalculoLibro {
  fin: string;
  regreso: string;
  avisos: string[];
}

export interface PasoSolicitud {
  fecha: string;
  usuario: string;
  accion: string;
  fecha_inicio: string | null;
  dias: number | null;
  comentario: string;
}

export interface EmpleadoLibro {
  id: number;
  nombre: string;
  fk_centro_costo: number;
  centro_costo: string;
}

export interface EventoCalendario {
  id: string;
  fk_user: number;
  /** Estado de la solicitud o 'registrada' (vacación ya liquidada en Crear vacaciones). */
  tipo: string;
  titulo: string;
  inicio: string;
  fin: string;
}

/** Acción sobre una solicitud (la decide quien la tiene: el empleado o quien aprueba). */
export type AccionLibro = 'proponer' | 'aceptar' | 'cancelar' | 'aprobar' | 'sugerir' | 'rechazar';

/** Texto de cada paso del historial. */
export const TEXTO_PASO: Record<string, string> = {
  creada: 'Creó la solicitud',
  creada_por_rrhh: 'Registró la solicitud a nombre del empleado',
  modificada: 'Cambió las fechas',
  contrapropuesta: 'Propuso otra fecha',
  sugerida: 'Sugirió otra fecha',
  sugerencia_aceptada: 'Aceptó la fecha sugerida',
  sugerencia_aprobada: 'Aprobó la fecha sugerida',
  aprobada: 'Aprobó',
  rechazada: 'Rechazó',
  cancelada: 'Canceló',
  liquidada: 'Registró las vacaciones (Crear vacaciones)',
  liquidacion_eliminada: 'Eliminó el registro de vacaciones: vuelve a quedar aprobada',
};

/** dd/mm/aaaa de una fecha AAAA-MM-DD (sin pasar por Date: sin corrimiento de zona horaria). */
export const fechaCorta = (f: string | null | undefined): string =>
  f ? f.slice(0, 10).split('-').reverse().join('/') : '';

/** Inicio, fin y días vigentes: los sugeridos mientras está "sugerida". */
export function fechasVigentes(s: SolicitudVacaciones): {
  inicio: string;
  fin: string;
  dias: number;
} {
  if (s.estado === 'sugerida') {
    return {
      inicio: s.sugerida_inicio ?? s.fecha_inicio,
      fin: s.sugerida_fin ?? s.fecha_fin,
      dias: s.sugerida_dias ?? s.dias,
    };
  }
  return { inicio: s.fecha_inicio, fin: s.fecha_fin, dias: s.dias };
}

/** Libro de vacaciones (web/nomina/libro-vacaciones). */
@Injectable({ providedIn: 'root' })
export class LibroVacacionesApi {
  private readonly http = inject(HttpClient);

  private post<T>(ruta: string, cuerpo: object): Promise<T> {
    return firstValueFrom(this.http.post<T>(`${BASE}/${ruta}`, cuerpo));
  }

  /** `idUsuario` 0: el propio usuario. */
  contexto(idUsuario = 0): Promise<ContextoLibro> {
    return this.post('contexto', { fk_user: idUsuario });
  }
  calcular(p: {
    fk_user?: number;
    inicio: string;
    dias: number;
    excluir?: number;
  }): Promise<CalculoLibro> {
    return this.post('calcular', p);
  }
  crear(p: {
    fk_user?: number;
    inicio: string;
    dias: number;
    comentario: string;
  }): Promise<{ id: number; avisos: string[] }> {
    return this.post('crear', p);
  }
  /** Acción sobre una solicitud: inicio y días solo en proponer y sugerir. */
  accion(
    accion: AccionLibro,
    p: { id: number; inicio?: string; dias?: number; comentario?: string },
  ): Promise<{ status: 'ok'; avisos?: string[] }> {
    return this.post(accion, p);
  }
  historial(id: number): Promise<PasoSolicitud[]> {
    return this.post('historial', { id });
  }
  bandeja(historial: boolean): Promise<{
    filas: SolicitudVacaciones[];
    conteo: Record<string, number>;
  }> {
    return this.post('bandeja', { historial });
  }
  calendario(
    desde: string,
    hasta: string,
    idCentroCosto: number,
  ): Promise<{ empleados: EmpleadoLibro[]; eventos: EventoCalendario[] }> {
    return this.post('calendario', { desde, hasta, fk_centro_costo: idCentroCosto });
  }
  empleados(): Promise<EmpleadoLibro[]> {
    return firstValueFrom(this.http.get<EmpleadoLibro[]>(`${BASE}/empleados`));
  }
}
