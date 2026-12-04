import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SesionWebService, type UsuarioAutenticado } from '@erp/domain/auth';
import { AccesoTercerosService } from '@erp/domain/terceros';

/** Permiso de Dolibarr para ver todos los terceros (sin él, solo los del comercial). */
export const PERMISO_VER_TODOS_TERCEROS = 'societe.client.voir';

/** Si el usuario ve todos los terceros o solo los suyos (null = todos). */
export async function comercialDeSesion(
  sesiones: SesionWebService,
  acceso: AccesoTercerosService,
  actor: UsuarioAutenticado,
): Promise<number | null> {
  return acceso.comercial(
    actor,
    actor.admin || (await sesiones.tienePermiso(actor, PERMISO_VER_TODOS_TERCEROS)),
  );
}

/**
 * Va después de SesionWebGuard en las APIs de un tercero (`:idTercero`, o `:id` en
 * /web/terceros/:id): sin `societe.client.voir`, solo los terceros de los que el usuario es
 * comercial, como restrictedArea('societe') de Dolibarr. Los demás responden 404 (no se dice si
 * existe). Corrige erp-node: la ficha y sus pestañas no aplicaban la restricción.
 */
@Injectable()
export class AccesoTerceroGuard implements CanActivate {
  constructor(
    private readonly sesiones: SesionWebService,
    private readonly acceso: AccesoTercerosService,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const req = contexto
      .switchToHttp()
      .getRequest<{ params?: Record<string, string>; usuario?: UsuarioAutenticado }>();
    const crudo = req.params?.idTercero ?? req.params?.id;
    const id = Number(crudo);
    // Sin tercero en la ruta, o un id inválido (lo rechaza ParseIntPipe con 400).
    if (!crudo || !Number.isInteger(id) || id <= 0 || !req.usuario) return true;
    const comercial = await comercialDeSesion(this.sesiones, this.acceso, req.usuario);
    if (!(await this.acceso.puedeVer(req.usuario, comercial, [id]))) {
      throw new NotFoundException({ error: 'El tercero no existe.' });
    }
    return true;
  }
}
