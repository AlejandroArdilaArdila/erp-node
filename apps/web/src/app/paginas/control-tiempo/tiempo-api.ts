import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

const BASE = '/api/web/control-tiempo/registros';

/** Período y filtros de la cabecera. */
export interface PeriodoTiempo {
  desde: string;
  hasta: string;
  empleado: number | null;
  /** '1' rotativos, '0' no rotativos, '' todos. */
  rotativo: '' | '0' | '1';
}

export interface TipoMarcacion {
  id: number;
  codigo: string;
  descripcion: string;
  color: string;
}
export interface EmpleadoTiempo {
  id: number;
  nombre: string;
  login: string;
}

export const ORDENABLES_REGISTRO_TIEMPO = [
  'id',
  'fechaHora',
  'empleado',
  'login',
  'tipo',
  'turno',
  'alerta',
  'motivoAlerta',
  'origen',
  'verificacion',
  'ip',
] as const;

export interface RegistroTiempoFila {
  id: number;
  fechaHora: string;
  idUsuario: number;
  empleado: string;
  login: string | null;
  tipo: number;
  turnoCodigo: string | null;
  turnoDescripcion: string | null;
  turnoColor: string | null;
  alerta: boolean;
  motivoAlerta: string | null;
  origen: string | null;
  verificacion: string | null;
  ip: string | null;
  observaciones: string | null;
  sinRestriccion: boolean;
  motivoExcepcion: string | null;
}

export const ORDENABLES_INTENTO_TIEMPO = [
  'id',
  'fechaHora',
  'empleado',
  'login',
  'tipo',
  'exitoso',
  'motivoRechazo',
  'origen',
  'idRegistro',
  'ip',
] as const;

export interface IntentoTiempoFila {
  id: number;
  fechaHora: string;
  idUsuario: number;
  empleado: string;
  login: string | null;
  tipo: number | null;
  exitoso: boolean;
  motivoRechazo: string | null;
  origen: string | null;
  idRegistro: number | null;
  ip: string | null;
}

export interface TarjetasTiempo {
  registros: number;
  conAlerta: number;
  empleados: number;
  fallidos: number;
}

export interface DiaTiempoFila {
  idUsuario: number;
  empleado: string;
  login: string;
  fecha: string;
  entrada: string | null;
  salidaAlmuerzo: string | null;
  retornoAlmuerzo: string | null;
  salida: string | null;
  minutosAlmuerzo: number;
  horasNetas: number;
  completo: boolean;
}

export interface MesTiempoFila {
  idUsuario: number;
  empleado: string;
  login: string;
  dias: number;
  horasNetas: number;
  horasSemana: number;
  porcentaje: number | null;
}

function parametros(p: PeriodoTiempo): HttpParams {
  let h = new HttpParams().set('desde', p.desde).set('hasta', p.hasta);
  if (p.empleado) h = h.set('empleado', p.empleado);
  if (p.rotativo) h = h.set('rotativo', p.rotativo);
  return h;
}

/** Control de tiempo · Registros (/api/web/control-tiempo/registros). */
@Injectable({ providedIn: 'root' })
export class RegistrosTiempoApi {
  private readonly http = inject(HttpClient);

  catalogos(): Promise<{ tipos: TipoMarcacion[]; empleados: EmpleadoTiempo[] }> {
    return firstValueFrom(
      this.http.get<{ tipos: TipoMarcacion[]; empleados: EmpleadoTiempo[] }>(`${BASE}/catalogos`),
    );
  }

  tarjetas(p: PeriodoTiempo): Promise<TarjetasTiempo> {
    return firstValueFrom(
      this.http.get<TarjetasTiempo>(`${BASE}/tarjetas`, { params: parametros(p) }),
    );
  }

  registros(
    p: PeriodoTiempo,
    c: ConsultaServidor,
  ): Promise<{ filas: RegistroTiempoFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: RegistroTiempoFila[]; total: number }>(`${BASE}/consulta`, c, {
        params: parametros(p),
      }),
    );
  }

  intentos(
    p: PeriodoTiempo,
    c: ConsultaServidor,
  ): Promise<{ filas: IntentoTiempoFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: IntentoTiempoFila[]; total: number }>(`${BASE}/intentos`, c, {
        params: parametros(p),
      }),
    );
  }

  porDia(p: PeriodoTiempo): Promise<DiaTiempoFila[]> {
    return firstValueFrom(
      this.http.get<DiaTiempoFila[]>(`${BASE}/por-dia`, { params: parametros(p) }),
    );
  }

  porEmpleado(p: PeriodoTiempo): Promise<MesTiempoFila[]> {
    return firstValueFrom(
      this.http.get<MesTiempoFila[]>(`${BASE}/por-empleado`, { params: parametros(p) }),
    );
  }

  eliminar(id: number): Promise<{ ok: true }> {
    return firstValueFrom(this.http.delete<{ ok: true }>(`${BASE}/${id}`));
  }
}

export type EstadoHorario = 'configurado' | 'rotativo' | 'falta';
export interface HorarioEmpleadoFila {
  id: number;
  nombre: string;
  login: string;
  estado: EstadoHorario;
  detalle: string;
}

/** Control de tiempo · Estado de horarios (/api/web/control-tiempo/horarios). */
@Injectable({ providedIn: 'root' })
export class HorariosTiempoApi {
  private readonly http = inject(HttpClient);

  estado(): Promise<HorarioEmpleadoFila[]> {
    return firstValueFrom(this.http.get<HorarioEmpleadoFila[]>('/api/web/control-tiempo/horarios'));
  }
}

// ── Mi jornada ─────────────────────────────────────────────────────────────────────────────

export interface LineaJornada {
  tipo: number;
  descripcion: string;
  color: string;
  icono: string;
  horaEsperada: string | null;
  hecho: boolean;
  hora: string | null;
  observaciones: string | null;
  alerta: boolean;
  motivoAlerta: string | null;
  reservado: boolean;
  motivoReserva: string | null;
  excepcion: boolean;
}

export interface EstadoMiJornada {
  fecha: string;
  puedeEscribir: boolean;
  marcaPorLector: boolean;
  rotativo: boolean;
  siguiente: { id: number; descripcion: string; color: string; icono: string } | null;
  jornadaCompleta: boolean;
  turnoPlanificado: {
    codigo: string;
    descripcion: string;
    color: string | null;
    rango: string | null;
  } | null;
  conceptosElegibles: { id: number; etiqueta: string }[];
  reservada: { id: number; tipo: number; descripcion: string; motivo: string | null } | null;
  linea: LineaJornada[];
  hoy: { minutosBrutos: number; minutosAlmuerzo: number; horasNetas: number };
  semana: { numero: number; horasNetas: number; horasEsperadas: number; porcentaje: number };
  mes: { horasNetas: number; dias: number; horasEsperadas: number; alerta: boolean };
}

export interface ResultadoMarcar {
  id: number;
  tipo: number;
  descripcion: string;
  alerta: boolean;
  mensaje: string;
  siguienteTipo: number;
  siguienteDescripcion: string;
}

/** Solicitud de horas extra propia (texto plano de la actividad). */
export interface HoraExtraJornada {
  id: number;
  fecha: string;
  desde: string;
  hasta: string;
  horas: number;
  actividad: string;
  estado: string;
  editable: boolean;
}

/** Salida marcada después de la hora pactada, sin horas extra que la justifiquen. */
export interface SalidaTardia {
  fecha: string;
  horaDesde: string;
  horaHasta: string;
  motivoAlerta: string;
}

export interface DiaProgramacion {
  fecha: string;
  esHoy: boolean;
  tieneTurno: boolean;
  codigo: string | null;
  descripcion: string | null;
  color: string;
  horaInicio: string | null;
  horaFin: string | null;
}

export interface ExtrasMiJornada {
  permiteHorasExtra: boolean;
  tieneEntradaYSalida: boolean;
  horasExtra: HoraExtraJornada[];
  salidasTardias: SalidaTardia[];
  programacion: DiaProgramacion[];
}

@Injectable({ providedIn: 'root' })
export class MiJornadaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/control-tiempo/mi-jornada';

  estado(): Promise<EstadoMiJornada> {
    return firstValueFrom(this.http.get<EstadoMiJornada>(this.base));
  }

  marcar(datos: {
    tipo: number;
    observaciones: string;
    turno: number;
    comentarioTurno: string;
  }): Promise<ResultadoMarcar> {
    return firstValueFrom(this.http.post<ResultadoMarcar>(`${this.base}/marcar`, datos));
  }

  excepcion(tipo: number, motivo: string): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string }>(`${this.base}/excepcion`, { tipo, motivo }),
    );
  }

  extras(): Promise<ExtrasMiJornada> {
    return firstValueFrom(this.http.get<ExtrasMiJornada>(`${this.base}/extras`));
  }

  registrarHorasExtra(datos: {
    fecha: string;
    desde: string;
    hasta: string;
    actividad: string;
  }): Promise<{ id: number; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ id: number; mensaje: string }>(`${this.base}/horas-extra`, datos),
    );
  }

  actualizarHorasExtra(
    id: number,
    datos: { desde: string; hasta: string; actividad: string },
  ): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.put<{ mensaje: string }>(`${this.base}/horas-extra/${id}`, datos),
    );
  }

  justificarSalida(fecha: string, actividad: string): Promise<{ mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ mensaje: string }>(`${this.base}/justificar-salida`, { fecha, actividad }),
    );
  }
}
