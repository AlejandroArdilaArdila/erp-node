import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Usuario de la sesión (GET /api/web/sesion). Nunca trae credenciales. */
export interface UsuarioWeb {
  id: number;
  login: string;
  nombre: string;
  admin: boolean;
  /** Superadministrador de Dolibarr (todas las entidades). */
  superadmin?: boolean;
}

interface Perfil {
  usuario: UsuarioWeb;
  permisos: string[];
  /** Funciones que el cliente enciende por entorno (p. ej. `nomina` con NOMINA_WEB). */
  funciones?: string[];
}

/** Mensaje de error de la API ({ error }) o uno genérico. */
export function mensajeDeError(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    if (e.status === 0) return 'No hay conexión con el servidor.';
    const cuerpo = e.error as { error?: unknown; message?: unknown } | null;
    if (typeof cuerpo?.error === 'string') return cuerpo.error;
    if (typeof cuerpo?.message === 'string') return cuerpo.message;
  }
  return 'Ocurrió un error inesperado. Intente de nuevo.';
}

/**
 * Sesión de la aplicación (API /api/web/sesion). El token vive en una cookie httpOnly que
 * JavaScript no puede leer: aquí solo se guarda quién es el usuario y sus permisos.
 */
@Injectable({ providedIn: 'root' })
export class SesionService {
  private readonly http = inject(HttpClient);
  private readonly perfil = signal<Perfil | null>(null);
  /** Se consultó al servidor al menos una vez (para no repetir en cada navegación). */
  private consultado = false;

  readonly usuario = computed(() => this.perfil()?.usuario ?? null);
  readonly permisos = computed(() => new Set(this.perfil()?.permisos ?? []));
  readonly funciones = computed(() => new Set(this.perfil()?.funciones ?? []));

  /** ¿El cliente tiene encendida la función (variable de entorno del servidor)? */
  encendida(funcion: string): boolean {
    return this.funciones().has(funcion);
  }

  /**
   * ¿Tiene el permiso? `modulo.permiso[.subpermiso]` exacto, o cualquiera que empiece así
   * (p. ej. `integrospos` = algún permiso de integrospos). Varios separados por `|`: basta uno
   * (`admin|integros.bloqueoperiodos.leer`). El administrador de Dolibarr ve todo.
   */
  tiene(permiso: string | undefined): boolean {
    if (!permiso) return true;
    if (this.usuario()?.admin) return true;
    if (permiso.includes('|')) return permiso.split('|').some((p) => this.tiene(p));
    const permisos = this.permisos();
    if (permisos.has(permiso)) return true;
    for (const p of permisos) if (p.startsWith(`${permiso}.`)) return true;
    return false;
  }

  /** Carga la sesión desde la cookie (si la hay). Devuelve si hay sesión. */
  async cargar(forzar = false): Promise<boolean> {
    if (this.consultado && !forzar) return this.perfil() !== null;
    this.consultado = true;
    try {
      this.perfil.set(await firstValueFrom(this.http.get<Perfil>('/api/web/sesion')));
    } catch {
      this.perfil.set(null);
    }
    return this.perfil() !== null;
  }

  async iniciar(usuario: string, clave: string): Promise<void> {
    await firstValueFrom(this.http.post('/api/web/sesion', { usuario, clave }));
    await this.cargar(true);
  }

  async cerrar(): Promise<void> {
    try {
      await firstValueFrom(this.http.delete('/api/web/sesion'));
    } finally {
      this.olvidar();
    }
  }

  /** La sesión venció (401): se olvida en el navegador. */
  olvidar(): void {
    this.perfil.set(null);
    this.consultado = true;
  }
}
