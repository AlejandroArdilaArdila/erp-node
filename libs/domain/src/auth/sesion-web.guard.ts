import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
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

const CLAVE_PERMISO = 'erp:permiso-web';
/**
 * Permiso de Dolibarr que exige una API web (`modulo.permiso[.subpermiso]` o solo `modulo`), en el
 * controlador o en el método. Va con `@UseGuards(SesionWebGuard)`; sin el permiso, 403.
 */
export const PermisoWeb = (permiso: string) => SetMetadata(CLAVE_PERMISO, permiso);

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
 * Protege las APIs de la aplicación web: exige la cookie de sesión vigente, en métodos que cambian
 * datos la cabecera `x-erp-web` y, si la ruta lo declara, el permiso de `@PermisoWeb`. Deja el
 * usuario en `req.usuario` (@UsuarioActual).
 */
@Injectable()
export class SesionWebGuard implements CanActivate {
  constructor(
    private readonly sesiones: SesionWebService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const req = contexto.switchToHttp().getRequest<RequestAutenticado>();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers[CABECERA_WEB] !== '1') {
      throw new ForbiddenException({ error: 'Petición no permitida.' });
    }
    const token = leerCookie(req.headers.cookie, COOKIE_SESION_WEB);
    const sesion = token ? await this.sesiones.usuarioDeToken(token) : null;
    if (!sesion) throw new UnauthorizedException({ error: 'Sesión vencida o no iniciada.' });
    req.usuario = sesion.usuario;
    const permiso = this.reflector.getAllAndOverride<string | undefined>(CLAVE_PERMISO, [
      contexto.getHandler(),
      contexto.getClass(),
    ]);
    if (permiso && !(await this.sesiones.tienePermiso(sesion.usuario, permiso))) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
    return true;
  }
}
