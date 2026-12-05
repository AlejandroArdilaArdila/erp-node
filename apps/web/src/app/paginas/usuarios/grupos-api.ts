import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { type CriterioPermisos, rutaPermisos, type VistaPermisos } from './usuarios-api';

/** Contrato de /api/web/grupos (apps/api, GruposWebController / GruposPermisosService). */
export interface GrupoFila {
  id: number;
  nombre: string;
  nota: string | null;
  miembros: number;
  permisos: number;
  creado: string | null;
  modificado: string | null;
}
export interface MiembroGrupo {
  id: number;
  login: string;
  nombre: string;
  activo: boolean;
  admin: boolean;
}
export interface FichaGrupo extends GrupoFila {
  miembrosLista: MiembroGrupo[];
}

@Injectable({ providedIn: 'root' })
export class GruposApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/grupos';

  listar(): Promise<GrupoFila[]> {
    return firstValueFrom(this.http.get<{ grupos: GrupoFila[] }>(this.base)).then((r) => r.grupos);
  }

  ficha(id: number): Promise<FichaGrupo> {
    return firstValueFrom(this.http.get<FichaGrupo>(`${this.base}/${id}`));
  }

  crear(nombre: string, nota: string | null): Promise<FichaGrupo> {
    return firstValueFrom(this.http.post<FichaGrupo>(this.base, { nombre, nota }));
  }

  actualizar(id: number, nombre: string, nota: string | null): Promise<FichaGrupo> {
    return firstValueFrom(this.http.put<FichaGrupo>(`${this.base}/${id}`, { nombre, nota }));
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}`));
  }

  agregarMiembro(id: number, idUsuario: number): Promise<void> {
    return firstValueFrom(this.http.put<void>(`${this.base}/${id}/miembros/${idUsuario}`, {}));
  }

  quitarMiembro(id: number, idUsuario: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}/miembros/${idUsuario}`));
  }

  permisos(id: number): Promise<VistaPermisos> {
    return firstValueFrom(this.http.get<VistaPermisos>(`${this.base}/${id}/permisos`));
  }

  cambiarPermisos(
    id: number,
    accion: 'conceder' | 'quitar',
    c: CriterioPermisos,
  ): Promise<VistaPermisos> {
    const url = rutaPermisos(`${this.base}/${id}`, c);
    return firstValueFrom(
      accion === 'conceder'
        ? this.http.put<VistaPermisos>(url, {})
        : this.http.delete<VistaPermisos>(url),
    );
  }
}
