import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface PerfilHorario {
  id: number;
  nombre: string;
  descripcion: string;
  activo: boolean;
  creado: string | null;
  dias: number;
  franjas: number;
  usuarios: number;
}

export interface TipoMarcacionPerfil {
  id: number;
  codigo: string;
  descripcion: string;
  color: string;
  icono: string;
  hora: string | null;
  toleranciaMin: number;
  toleranciaMarcacionMin: number;
  toleranciaOperador: string;
}

export interface MarcacionDia {
  idTipo: number;
  codigo: string;
  descripcion: string;
  color: string;
  hora: string | null;
  toleranciaMin: number | null;
  toleranciaMarcacionMin: number | null;
}

export interface DiaPerfil {
  dia: number;
  nombre: string;
  franjas: Array<{ id: number; inicio: string; fin: string; marcaciones: MarcacionDia[] }>;
  minutos: number;
}

export interface DetallePerfil {
  perfil: PerfilHorario;
  dias: DiaPerfil[];
  minutosSemana: number;
  jornadasNomina: number;
  es24Horas: boolean;
}

export interface FranjaEnvio {
  dias: number[];
  hastaMedianoche?: boolean;
  desde?: string;
  marcaciones: Array<{
    idTipo: number;
    hora: string;
    toleranciaMin: number;
    toleranciaMarcacionMin: number;
  }>;
}

type Mensaje = { mensaje: string };

/** Administración · Perfiles de horario (/api/web/control-acceso/perfiles). */
@Injectable({ providedIn: 'root' })
export class PerfilesHorarioApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/control-acceso/perfiles';

  listar(): Promise<{ perfiles: PerfilHorario[]; tipos: TipoMarcacionPerfil[]; id24Horas: number }> {
    return firstValueFrom(
      this.http.get<{ perfiles: PerfilHorario[]; tipos: TipoMarcacionPerfil[]; id24Horas: number }>(
        this.base,
      ),
    );
  }

  detalle(id: number): Promise<DetallePerfil> {
    return firstValueFrom(this.http.get<DetallePerfil>(`${this.base}/${id}`));
  }

  crear(d: { nombre: string; descripcion: string }): Promise<Mensaje & { id: number }> {
    return firstValueFrom(this.http.post<Mensaje & { id: number }>(this.base, d));
  }

  editar(id: number, d: { nombre: string; descripcion: string }): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/${id}`, d));
  }

  eliminar(id: number): Promise<Mensaje> {
    return firstValueFrom(this.http.delete<Mensaje>(`${this.base}/${id}`));
  }

  guardarDias(id: number, d: FranjaEnvio): Promise<Mensaje> {
    return firstValueFrom(this.http.put<Mensaje>(`${this.base}/${id}/dias`, d));
  }

  quitarDias(id: number, dias: number[]): Promise<Mensaje> {
    return firstValueFrom(this.http.post<Mensaje>(`${this.base}/${id}/dias/quitar`, { dias }));
  }
}
