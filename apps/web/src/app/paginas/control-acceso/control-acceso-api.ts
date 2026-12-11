import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface IpAutorizada {
  id: number;
  ip: string;
  etiqueta: string;
  activa: boolean;
  creada: string | null;
  creadaPor: string;
  modificada: string | null;
}

export interface UsuarioAcceso {
  id: number;
  login: string;
  nombre: string;
  admin: boolean;
  cualquierIp: boolean;
}

export interface ConfiguracionAcceso {
  instalado: boolean;
  script: string;
  activo: boolean;
  registrar: boolean;
  mensaje: string;
  miIp: string;
  miIpAutorizada: boolean;
  ips: IpAutorizada[];
  usuarios: UsuarioAcceso[];
}

export interface RegistroAcceso {
  id: number;
  fecha: string | null;
  ip: string;
  login: string;
  resultado: string;
  motivo: string;
  navegador: string;
}

export interface RegistrosAcceso {
  filas: RegistroAcceso[];
  total: number;
  conteos: Record<string, number>;
  limite: number;
}

/** Textos de los resultados guardados por el ERP (llx_iac_log.result). */
export const RESULTADOS_ACCESO: Record<string, string> = {
  ALLOWED: 'Permitido',
  BLOCKED: 'Bloqueado',
  BYPASS: 'Sin restricción',
  WARNING: 'Aviso',
  FORCED_LOGOUT: 'Sesión cerrada',
};

/** Motivos de bloqueo (llx_iac_log.block_reason). */
export const MOTIVOS_ACCESO: Record<string, string> = {
  IP_BLOCKED: 'IP no autorizada',
  SCHEDULE_BLOCKED: 'Fuera de horario',
  SESSION_EXPIRED: 'Terminó su horario',
  ACCESS_REVOKED: 'Acceso revocado',
};

type Mensaje = { mensaje: string };

/** Administración · Control de acceso (/api/web/control-acceso). */
@Injectable({ providedIn: 'root' })
export class ControlAccesoApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/control-acceso';

  leer(): Promise<ConfiguracionAcceso> {
    return firstValueFrom(this.http.get<ConfiguracionAcceso>(this.base));
  }

  guardar(d: { activo: boolean; registrar: boolean; mensaje: string }): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(this.base, d));
  }

  crearIp(d: { ip: string; etiqueta: string }): Promise<Mensaje & { id: number }> {
    return firstValueFrom(this.http.post<Mensaje & { id: number }>(`${this.base}/ips`, d));
  }

  editarIp(id: number, d: { etiqueta: string; activa: boolean }): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/ips/${id}`, d));
  }

  eliminarIp(id: number): Promise<Mensaje> {
    return firstValueFrom(this.http.delete<Mensaje>(`${this.base}/ips/${id}`));
  }

  cualquierIp(idUsuario: number, valor: boolean): Promise<Mensaje> {
    return firstValueFrom(
      this.http.put<Mensaje>(`${this.base}/usuarios/${idUsuario}/cualquier-ip`, { valor }),
    );
  }

  registros(desde: string, hasta: string): Promise<RegistrosAcceso> {
    return firstValueFrom(
      this.http.get<RegistrosAcceso>(`${this.base}/registros`, { params: { desde, hasta } }),
    );
  }

  borrarRegistros(antesDe: string): Promise<Mensaje> {
    return firstValueFrom(
      this.http.delete<Mensaje>(`${this.base}/registros`, { params: { antesDe } }),
    );
  }
}
