import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { RequestAutenticado } from './api-key.guard.js';
import { SesionWebService } from './sesion-web.service.js';

/** Nombre de la cookie de sesión de la aplicación web. */
export const COOKIE_SESION_WEB = 'erp_sesion';
/**
 * Cabecera que el frontend manda en toda petición que cambia datos. Junto con SameSite=Strict
 * en la cookie, evita que otro sitio dispare acciones con la sesión del usuario (CSRF): un
 * formulario de otro sitio no puede poner cabeceras propias.
 */
export const CABECERA_WEB = 'x-erp-web';

/** Valor de una cookie en la cabecera Cookie (sin dependencias). */
export function leerCookie(cabecera: string | undefined, nombre: string): string | null {
  if (!cabecera) return null;
  for (const parte of cabecera.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) {
      try {
        return decodeURIComponent(parte.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Protege las APIs de la aplicación web: exige la cookie de sesión vigente y, en métodos que
 * cambian datos, la cabecera `x-erp-web`. Deja el usuario en `req.usuario` (@UsuarioActual).
 */
@Injectable()
export class SesionWebGuard implements CanActivate {
  constructor(private readonly sesiones: SesionWebService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const req = contexto.switchToHttp().getRequest<RequestAutenticado>();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers[CABECERA_WEB] !== '1') {
      throw new ForbiddenException({ error: 'Petición no permitida.' });
    }
    const token = leerCookie(req.headers.cookie, COOKIE_SESION_WEB);
    const sesion = token ? await this.sesiones.usuarioDeToken(token) : null;
    if (!sesion) throw new UnauthorizedException({ error: 'Sesión vencida o no iniciada.' });
    req.usuario = sesion.usuario;
    return true;
  }
}
