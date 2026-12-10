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
