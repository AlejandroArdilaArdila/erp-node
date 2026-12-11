import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export type ModoHorario = 'admin' | 'sin' | 'inactivo' | 'perfil' | 'propio';

export interface UsuarioHorario {
  id: number;
  login: string;
  nombre: string;
  admin: boolean;
  conHorario: boolean;
  activo: boolean;
  idPerfil: number | null;
  perfil: string;
  franjasPropias: number;
  modo: ModoHorario;
}

export interface DiaSemanaAcceso {
  dia: number;
  nombre: string;
  franjas: Array<{ inicio: string; fin: string }>;
}

export interface EstadoAhora {
  dentro: boolean;
  termina: string | null;
  proxima: { dia: string; inicio: string; fin: string; enDias: number } | null;
}

export interface DetalleHorarioUsuario {
  usuario: UsuarioHorario;
  semana: DiaSemanaAcceso[];
  propias: DiaSemanaAcceso[];
  ahora: EstadoAhora;
}

export interface MiHorario {
  instalado: boolean;
  controlActivo: boolean;
  modo: ModoHorario;
  perfil: string;
  semana: DiaSemanaAcceso[];
  ahora: EstadoAhora | null;
}

/** Textos de cada modo de horario. */
export const MODOS_HORARIO: Record<ModoHorario, string> = {
  admin: 'Administrador: sin restricción',
  sin: 'Sin horario',
  inactivo: 'Horario apagado',
  perfil: 'Perfil',
  propio: 'Horario propio',
};

/** «Hasta las 12:00» o «Próximo acceso: Viernes 08:00–12:00». */
export function textoEstado(e: EstadoAhora | null): string {
  if (!e) return '';
  if (e.dentro) {
    const [fecha, hora] = (e.termina ?? '').split(' ');
    const hoy = new Date();
    const d = (x: number) => String(x).padStart(2, '0');
    const esHoy = fecha === `${hoy.getFullYear()}-${d(hoy.getMonth() + 1)}-${d(hoy.getDate())}`;
    return `Dentro del horario hasta ${esHoy ? 'las ' + hora : (fecha ?? '') + ' ' + (hora ?? '')}`;
  }
  if (!e.proxima) return 'Fuera de horario: no tiene ningún día con acceso';
  const p = e.proxima;
  const cuando =
    p.enDias === 0
      ? 'hoy'
      : p.enDias === 1
        ? 'mañana'
        : p.enDias === 7
          ? `el próximo ${p.dia.toLowerCase()}`
          : p.dia.toLowerCase();
  return `Fuera de horario · próximo acceso ${cuando} de ${p.inicio} a ${p.fin}`;
}

type Mensaje = { mensaje: string };

export interface ConfiguracionHorario {
  instalado: boolean;
  activo: boolean;
  avisoMinutos: number;
  nuevos24h: boolean;
  idPerfil24h: number | null;
  sinHorario: number;
  fueraDe24h: number;
}

/** Horarios de usuarios y «Mi horario» (/api/web/control-acceso). */
@Injectable({ providedIn: 'root' })
export class HorariosUsuarioApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/control-acceso';

  miHorario(): Promise<MiHorario> {
    return firstValueFrom(this.http.get<MiHorario>(`${this.base}/mi-horario`));
  }

  listar(): Promise<{ usuarios: UsuarioHorario[]; perfiles: Array<{ id: number; nombre: string }> }> {
    return firstValueFrom(
      this.http.get<{ usuarios: UsuarioHorario[]; perfiles: Array<{ id: number; nombre: string }> }>(
        `${this.base}/usuarios`,
      ),
    );
  }

  detalle(id: number): Promise<DetalleHorarioUsuario> {
    return firstValueFrom(this.http.get<DetalleHorarioUsuario>(`${this.base}/usuarios/${id}`));
  }

  asignar(id: number, d: { modo: 'sin' | 'perfil' | 'propio'; idPerfil?: number | null }): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/usuarios/${id}/horario`, d));
  }

  activar(id: number, activo: boolean): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/usuarios/${id}/activo`, { activo }));
  }

  guardarDias(
    id: number,
    d: { dias: number[]; franjas: Array<{ inicio: string; fin: string }> },
  ): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/usuarios/${id}/dias`, d));
  }

  quitarDias(id: number, dias: number[]): Promise<Mensaje> {
    return firstValueFrom(this.http.post<Mensaje>(`${this.base}/usuarios/${id}/dias/quitar`, { dias }));
  }

  configuracion(): Promise<ConfiguracionHorario> {
    return firstValueFrom(this.http.get<ConfiguracionHorario>(`${this.base}/horario`));
  }

  guardarConfiguracion(d: { activo: boolean; avisoMinutos: number; nuevos24h: boolean }): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/horario`, d));
  }

  pasarTodosA24h(): Promise<Mensaje> {
    return firstValueFrom(this.http.post<Mensaje>(`${this.base}/horario/acceso-24h`, {}));
  }
}
