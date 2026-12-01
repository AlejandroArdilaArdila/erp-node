import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/**
 * Contrato de /api/web/usuarios (apps/api, UsuariosWebController / AdministracionUsuariosService).
 * Nunca trae claves, api_key ni PIN. Fechas `YYYY-MM-DD HH:mm:ss` en hora local.
 */
export interface UsuarioFila {
  id: number;
  login: string;
  nombre: string | null;
  apellido: string | null;
  correo: string | null;
  cargo: string | null;
  admin: boolean;
  empleado: boolean;
  activo: boolean;
  ultimoIngreso: string | null;
}

export interface UsuarioFicha extends UsuarioFila {
  telefono: string | null;
  movil: string | null;
  idSupervisor: number | null;
  supervisor: string | null;
  creado: string | null;
  modificado: string | null;
  ultimoCambioClave: string | null;
  grupos: string[];
}

/** Lo que se envía al crear o editar (al crear, además `clave`). */
export interface DatosUsuario {
  login: string;
  nombre: string | null;
  apellido: string | null;
  correo: string | null;
  telefono: string | null;
  movil: string | null;
  cargo: string | null;
  admin: boolean;
  empleado: boolean;
  idSupervisor: number | null;
}

export interface Eliminable {
  eliminable: boolean;
  motivos: string[];
}

@Injectable({ providedIn: 'root' })
export class UsuariosApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/usuarios';

  listar(): Promise<UsuarioFila[]> {
    return firstValueFrom(this.http.get<{ usuarios: UsuarioFila[] }>(this.base)).then(
      (r) => r.usuarios,
    );
  }

  ficha(id: number): Promise<UsuarioFicha> {
    return firstValueFrom(this.http.get<UsuarioFicha>(`${this.base}/${id}`));
  }

  crear(datos: DatosUsuario & { clave: string }): Promise<UsuarioFicha> {
    return firstValueFrom(this.http.post<UsuarioFicha>(this.base, datos));
  }

  actualizar(id: number, datos: DatosUsuario): Promise<UsuarioFicha> {
    return firstValueFrom(this.http.put<UsuarioFicha>(`${this.base}/${id}`, datos));
  }

  cambiarEstado(id: number, activo: boolean): Promise<UsuarioFicha> {
    return firstValueFrom(this.http.put<UsuarioFicha>(`${this.base}/${id}/estado`, { activo }));
  }

  cambiarClave(id: number, clave: string): Promise<void> {
    return firstValueFrom(this.http.put<void>(`${this.base}/${id}/clave`, { clave }));
  }

  eliminable(id: number): Promise<Eliminable> {
    return firstValueFrom(this.http.get<Eliminable>(`${this.base}/${id}/eliminable`));
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base}/${id}`));
  }
}

/** "Nombre Apellido" o el login. */
export function nombreUsuario(u: Pick<UsuarioFila, 'nombre' | 'apellido' | 'login'>): string {
  return [u.nombre, u.apellido].filter(Boolean).join(' ') || u.login;
}
