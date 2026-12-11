import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { verificarPasswordDolibarr } from '@erp/dolibarr';
import { formatearFechaHora, leerFechaHora, Reloj } from '@erp/shared';
import { PermisosRepositorio } from './permisos.repositorio.js';
import { TokensRepositorio } from './tokens.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';
import { UsuariosRepositorio } from './usuarios.repositorio.js';

/**
 * Sesión de la aplicación web nueva (apps/web, ADR 0009). No es el contrato de apipos: API nueva
 * en `/api/web/sesion`, con el token en una cookie httpOnly (nunca visible para JavaScript).
 *
 * - Usuarios y contraseñas actuales de Dolibarr (`llx_user`, misma verificación que el POS).
 * - El token se guarda solo como sha256 en `llx_personal_access_tokens`, con nombre `erp-web-…`
 *   (un token por navegador) y vence a las `HORAS_SESION` del inicio.
 * - Límite de intentos: `MAX_FALLOS` fallos por usuario e IP en `VENTANA_MS` → 429 hasta que
 *   pase la ventana. En memoria: un proceso por cliente (ADR 0007).
 */
export const HORAS_SESION = 12;
const MAX_FALLOS = 5;
const VENTANA_MS = 15 * 60_000;
const PREFIJO_TOKEN = 'erp-web-';

export interface UsuarioWeb {
  id: number;
  login: string;
  nombre: string;
  admin: boolean;
  /** Superadministrador de Dolibarr (entity 0): la barra superior lo muestra en su insignia. */
  superadmin: boolean;
}

export type ResultadoInicio =
  | { ok: true; token: string; vence: Date; usuario: UsuarioWeb }
  | { ok: false; status: 400 | 401 | 403 | 429; error: string };

/**
 * Revisión extra antes de crear la sesión (control de acceso por IP), con el usuario ya
 * autenticado. La pone el controlador para que `auth` no dependa del dominio que la implementa.
 */
export type RevisionInicio = (
  usuario: UsuarioWeb,
) => Promise<{ ok: true; venceAntes?: Date | null } | { ok: false; error: string }>;

const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex');
const aUsuarioWeb = (u: UsuarioAutenticado): UsuarioWeb => ({
  id: u.id,
  login: u.login,
  nombre: u.nombre,
  admin: u.admin,
  superadmin: u.superadmin ?? false,
});

@Injectable()
export class SesionWebService {
  private readonly logger = new Logger(SesionWebService.name);
  private readonly fallos = new Map<string, { cantidad: number; desde: number }>();

  constructor(
    private readonly usuarios: UsuariosRepositorio,
    private readonly tokens: TokensRepositorio,
    private readonly permisos: PermisosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  async iniciar(
    login: unknown,
    clave: unknown,
    ip: string | null,
    revisar?: RevisionInicio,
  ): Promise<ResultadoInicio> {
    if (
      typeof login !== 'string' ||
      typeof clave !== 'string' ||
      login.trim() === '' ||
      clave === ''
    ) {
      return { ok: false, status: 400, error: 'Escriba el usuario y la clave.' };
    }
    const usuarioLogin = login.trim();
    const clavelimite = `${usuarioLogin.toLowerCase()}|${ip ?? ''}`;
    const ahora = this.reloj.ahora();
    const bloqueo = this.bloqueadoHasta(clavelimite, ahora.getTime());
    if (bloqueo !== null) {
      const minutos = Math.max(1, Math.ceil((bloqueo - ahora.getTime()) / 60_000));
      return {
        ok: false,
        status: 429,
        error: `Demasiados intentos. Intente de nuevo en ${minutos} minuto${minutos === 1 ? '' : 's'}.`,
      };
    }

    const usuario = await this.usuarios.buscarParaLogin(usuarioLogin);
    if (!usuario || !(await verificarPasswordDolibarr(clave, usuario.credenciales))) {
      this.registrarFallo(clavelimite, ahora.getTime());
      this.logger.warn({ ip }, 'Login web rechazado: usuario o clave incorrectos');
      return { ok: false, status: 401, error: 'Usuario o clave incorrectos.' };
    }
    if (usuario.statut !== 1) {
      return { ok: false, status: 403, error: 'El usuario está inactivo.' };
    }
    this.fallos.delete(clavelimite);
    let venceAntes: Date | null = null;
    if (revisar) {
      const r = await revisar(aUsuarioWeb(usuario));
      if (!r.ok) {
        this.logger.warn(
          { idUsuario: usuario.id, ip },
          'Login web rechazado por el control de acceso',
        );
        return { ok: false, status: 403, error: r.error };
      }
      venceAntes = r.venceAntes ?? null;
    }

    const token = randomBytes(32).toString('hex');
    const normal = new Date(ahora.getTime() + HORAS_SESION * 3_600_000);
    // Con control por horario la sesión vence al terminar el horario si es antes.
    const vence = venceAntes && venceAntes < normal ? venceAntes : normal;
    await this.transacciones.ejecutar((tx) =>
      this.tokens.crear(tx, {
        idUsuario: usuario.id,
        nombre: `${PREFIJO_TOKEN}${randomBytes(6).toString('hex')}`,
        hashAcceso: sha256(token),
        // Sin refresh: al vencer se vuelve a iniciar sesión.
        hashRefresh: sha256(randomBytes(32).toString('hex')),
        expiresAt: formatearFechaHora(vence),
        refreshExpiresAt: formatearFechaHora(vence),
        ahora: formatearFechaHora(ahora),
      }),
    );
    this.logger.log({ idUsuario: usuario.id, ip }, 'Inicio de sesión web');
    return { ok: true, token, vence, usuario: aUsuarioWeb(usuario) };
  }

  /** Usuario de una cookie de sesión válida y vigente, o null. */
  async usuarioDeToken(
    token: string,
  ): Promise<{ usuario: UsuarioAutenticado; idToken: number; vence: Date | null } | null> {
    if (!/^[0-9a-f]{64}$/.test(token)) return null;
    const fila = await this.tokens.buscarPorHashAcceso(sha256(token));
    const ahora = this.reloj.ahora();
    if (!fila || !fila.nombre.startsWith(PREFIJO_TOKEN)) return null;
    if (fila.expiresAt && leerFechaHora(fila.expiresAt) < ahora) return null;
    const usuario = await this.usuarios.buscarPorId(fila.idUsuario);
    if (!usuario || usuario.statut !== 1) return null;
    await this.tokens.marcarUso(fila.id, formatearFechaHora(ahora));
    return {
      usuario,
      idToken: fila.id,
      vence: fila.expiresAt ? leerFechaHora(fila.expiresAt) : null,
    };
  }

  /** Adelanta el vencimiento de la sesión (p. ej. porque terminó el horario de acceso). */
  async acortar(idToken: number, vence: Date): Promise<void> {
    await this.tokens.acortarVencimiento(idToken, formatearFechaHora(vence));
  }

  /** Cierra la sesión de esa cookie (si existe). */
  async cerrar(token: string): Promise<void> {
    const sesion = await this.usuarioDeToken(token);
    if (sesion) {
      await this.transacciones.ejecutar((tx) => this.tokens.eliminar(tx, sesion.idToken));
    }
  }

  /** Quién soy: el usuario y sus permisos ("modulo.permiso[.subpermiso]") para el menú. */
  async perfil(usuario: UsuarioAutenticado): Promise<{ usuario: UsuarioWeb; permisos: string[] }> {
    const permisos = (await this.permisos.todos(usuario.id))
      .filter((p) => p.modulo && p.perms)
      .map((p) => [p.modulo, p.perms, p.subperms].filter(Boolean).join('.'))
      .sort();
    return { usuario: aUsuarioWeb(usuario), permisos };
  }

  /**
   * ¿Tiene el permiso? `modulo.permiso[.subpermiso]` exacto, o cualquiera que empiece así (p. ej.
   * `integrospos`). El administrador de Dolibarr puede todo. Misma regla que el frontend.
   */
  async tienePermiso(usuario: UsuarioAutenticado, permiso: string): Promise<boolean> {
    if (usuario.admin) return true;
    const { permisos } = await this.perfil(usuario);
    return permisos.some((p) => p === permiso || p.startsWith(`${permiso}.`));
  }

  private bloqueadoHasta(clave: string, ahora: number): number | null {
    const f = this.fallos.get(clave);
    if (!f) return null;
    if (ahora - f.desde > VENTANA_MS) {
      this.fallos.delete(clave);
      return null;
    }
    return f.cantidad >= MAX_FALLOS ? f.desde + VENTANA_MS : null;
  }

  private registrarFallo(clave: string, ahora: number): void {
    const f = this.fallos.get(clave);
    if (!f || ahora - f.desde > VENTANA_MS) this.fallos.set(clave, { cantidad: 1, desde: ahora });
    else f.cantidad += 1;
  }
}
