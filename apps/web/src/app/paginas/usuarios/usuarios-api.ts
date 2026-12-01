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

// ── Pestañas de la ficha: permisos, grupos, notas, eventos, tokens y documentos ─────────────

export interface PermisoVista {
  id: number;
  nombre: string;
  concedido: boolean;
  /** Grupos por los que ya lo tiene (solo en usuarios). */
  heredadoDe: string[];
}
export interface ModuloPermisos {
  clave: string;
  nombre: string;
  permisos: PermisoVista[];
}
export interface VistaPermisos {
  administrador: boolean;
  editable: boolean;
  motivo: string | null;
  modulos: ModuloPermisos[];
}
export type CriterioPermisos = { idPermiso: number } | { modulo: string };

export interface Notas {
  publica: string | null;
  privada: string | null;
  editable: boolean;
}
export interface EventoUsuario {
  id: number;
  fecha: string;
  fin: string | null;
  codigo: string | null;
  tipo: string | null;
  titulo: string;
  nota: string | null;
  porcentaje: number;
  autor: string | null;
  asignado: string | null;
  tercero: string | null;
}
export interface TokenApi {
  id: number;
  servicio: string | null;
  terminacion: string | null;
  creado: string | null;
  vence: string | null;
  ultimoUso: string | null;
  usosMes: number;
  usosTotales: number;
  ipsPermitidas: string | null;
}
export interface Documento {
  nombre: string;
  tamano: number;
  fecha: string;
  autor: string | null;
}

/** Ruta de permisos de un usuario o un grupo según el criterio. */
export function rutaPermisos(base: string, c: CriterioPermisos): string {
  return 'modulo' in c
    ? `${base}/permisos/modulo/${encodeURIComponent(c.modulo)}`
    : `${base}/permisos/${c.idPermiso}`;
}

@Injectable({ providedIn: 'root' })
export class PestanasUsuarioApi {
  private readonly http = inject(HttpClient);
  private readonly base = (id: number) => `/api/web/usuarios/${id}`;

  permisos(id: number): Promise<VistaPermisos> {
    return firstValueFrom(this.http.get<VistaPermisos>(`${this.base(id)}/permisos`));
  }

  cambiarPermisos(
    id: number,
    accion: 'conceder' | 'quitar',
    c: CriterioPermisos,
  ): Promise<VistaPermisos> {
    const url = rutaPermisos(this.base(id), c);
    return firstValueFrom(
      accion === 'conceder'
        ? this.http.put<VistaPermisos>(url, {})
        : this.http.delete<VistaPermisos>(url),
    );
  }

  grupos(id: number): Promise<Array<{ id: number; nombre: string }>> {
    return firstValueFrom(
      this.http.get<{ grupos: Array<{ id: number; nombre: string }> }>(`${this.base(id)}/grupos`),
    ).then((r) => r.grupos);
  }

  agregarAGrupo(id: number, idGrupo: number): Promise<void> {
    return firstValueFrom(this.http.put<void>(`${this.base(id)}/grupos/${idGrupo}`, {}));
  }

  quitarDeGrupo(id: number, idGrupo: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${this.base(id)}/grupos/${idGrupo}`));
  }

  notas(id: number): Promise<Notas> {
    return firstValueFrom(this.http.get<Notas>(`${this.base(id)}/notas`));
  }

  guardarNotas(id: number, publica: string | null, privada: string | null): Promise<Notas> {
    return firstValueFrom(this.http.put<Notas>(`${this.base(id)}/notas`, { publica, privada }));
  }

  eventos(
    id: number,
    filtro: 'asignados' | 'sobre',
    desde: number,
    cantidad: number,
  ): Promise<{ eventos: EventoUsuario[]; total: number }> {
    return firstValueFrom(
      this.http.get<{ eventos: EventoUsuario[]; total: number }>(`${this.base(id)}/eventos`, {
        params: { filtro, desde, cantidad },
      }),
    );
  }

  tokens(id: number): Promise<{ tokens: TokenApi[]; tieneClaveApi: boolean; editable: boolean }> {
    return firstValueFrom(
      this.http.get<{ tokens: TokenApi[]; tieneClaveApi: boolean; editable: boolean }>(
        `${this.base(id)}/tokens`,
      ),
    );
  }

  revocarToken(id: number, idToken: number) {
    return firstValueFrom(
      this.http.delete<{ tokens: TokenApi[]; tieneClaveApi: boolean; editable: boolean }>(
        `${this.base(id)}/tokens/${idToken}`,
      ),
    );
  }

  documentos(
    id: number,
  ): Promise<{ documentos: Documento[]; editable: boolean; maximoBytes: number }> {
    return firstValueFrom(
      this.http.get<{ documentos: Documento[]; editable: boolean; maximoBytes: number }>(
        `${this.base(id)}/documentos`,
      ),
    );
  }

  subirDocumento(id: number, archivo: File) {
    const datos = new FormData();
    datos.append('archivo', archivo, archivo.name);
    return firstValueFrom(
      this.http.post<{ documentos: Documento[]; editable: boolean; maximoBytes: number }>(
        `${this.base(id)}/documentos`,
        datos,
      ),
    );
  }

  /** URL de descarga (la cookie de sesión viaja sola: misma página). */
  urlDocumento(id: number, nombre: string): string {
    return `${this.base(id)}/documentos/${encodeURIComponent(nombre)}`;
  }

  eliminarDocumento(id: number, nombre: string) {
    return firstValueFrom(
      this.http.delete<{ documentos: Documento[]; editable: boolean; maximoBytes: number }>(
        `${this.base(id)}/documentos/${encodeURIComponent(nombre)}`,
      ),
    );
  }
}

// ── Terminal POS (/api/web/usuarios/:id/terminal) ─────────────────────────────────────────────

export interface OpcionCatalogo {
  id: number;
  texto: string;
}
export interface TerminalUsuario {
  id: number;
  codigo: string;
  nombre: string;
  idBodega: number | null;
  datafonoCodigoTerminal: string | null;
  datafonoIdCajero: string | null;
  datafonoNumeroCaja: string | null;
  idResolucionFactura: number | null;
  idResolucionPos: number | null;
  idResolucionBorrador: number | null;
  enUso: boolean;
  cerrada: boolean;
  creada: string | null;
  modificada: string | null;
}
export type DatosTerminal = Pick<
  TerminalUsuario,
  | 'nombre'
  | 'idBodega'
  | 'datafonoCodigoTerminal'
  | 'datafonoIdCajero'
  | 'datafonoNumeroCaja'
  | 'idResolucionFactura'
  | 'idResolucionPos'
  | 'idResolucionBorrador'
>;
export interface VistaTerminal {
  modo: 'simple' | 'sucursales' | 'seleccionarCaja';
  terminal: TerminalUsuario | null;
  codigoSugerido: string;
  nombreSugerido: string;
  bodegaObligatoria: boolean;
  catalogo: {
    bodegas: OpcionCatalogo[];
    resolucionesFactura: OpcionCatalogo[];
    resolucionesPos: OpcionCatalogo[];
    resolucionesBorrador: OpcionCatalogo[];
  };
}

@Injectable({ providedIn: 'root' })
export class TerminalApi {
  private readonly http = inject(HttpClient);
  private readonly base = (id: number) => `/api/web/usuarios/${id}/terminal`;

  consultar(id: number): Promise<VistaTerminal> {
    return firstValueFrom(this.http.get<VistaTerminal>(this.base(id)));
  }

  guardar(id: number, datos: DatosTerminal): Promise<VistaTerminal> {
    return firstValueFrom(this.http.put<VistaTerminal>(this.base(id), datos));
  }

  cambiarUso(id: number, enUso: boolean): Promise<VistaTerminal> {
    return firstValueFrom(this.http.put<VistaTerminal>(`${this.base(id)}/uso`, { enUso }));
  }

  eliminar(id: number): Promise<VistaTerminal> {
    return firstValueFrom(this.http.delete<VistaTerminal>(this.base(id)));
  }
}
