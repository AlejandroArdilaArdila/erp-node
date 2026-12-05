import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RequestAutenticado } from './api-key.guard.js';
import { PermisosService } from './permisos.service.js';

/** Permiso de Dolibarr que exige una ruta y el mensaje de apipos cuando falta. */
export interface PermisoRequerido {
  perms: string;
  subperms: string;
  /** Texto de `abort(401, …)` en apipos. */
  mensaje: string;
  /** Status de la respuesta cuando falta el permiso (401 si no se indica). */
  status?: HttpStatus;
}

const CLAVE = 'erp:permiso-requerido';

/**
 * Exige un permiso de Dolibarr (`Usuario::tieneDerecho($perms, $subperms)` de
 * apipos) en una ruta. Va con `@UseGuards(ApiKeyGuard, PermisoGuard)`: sin el
 * permiso responde 401 { message }, como apipos.
 */
export const RequierePermiso = (permiso: PermisoRequerido) => SetMetadata(CLAVE, permiso);

/**
 * Verifica el permiso declarado con `@RequierePermiso`. Permite que dominios
 * que `auth` ya importa (terceros, pos) exijan permisos sin crear un ciclo:
 * la verificación ocurre en el controlador.
 */
@Injectable()
export class PermisoGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permisos: PermisosService,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const permiso = this.reflector.getAllAndOverride<PermisoRequerido | undefined>(CLAVE, [
      contexto.getHandler(),
      contexto.getClass(),
    ]);
    if (!permiso) return true;
    const usuario = contexto.switchToHttp().getRequest<RequestAutenticado>().usuario;
    if (!usuario) {
      throw new InternalServerErrorException('PermisoGuard requiere ApiKeyGuard antes.');
    }
    if (!(await this.permisos.tieneDerecho(usuario.id, permiso.perms, permiso.subperms))) {
      throw new HttpException(
        { message: permiso.mensaje },
        permiso.status ?? HttpStatus.UNAUTHORIZED,
      );
    }
    return true;
  }
}
