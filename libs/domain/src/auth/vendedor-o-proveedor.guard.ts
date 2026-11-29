import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AccesosProveedorService } from '@erp/domain/terceros';
import { HEADER_DOLAPIKEY, type RequestAutenticado } from './api-key.guard.js';
import { ApiKeyService } from './api-key.service.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

type RequestPortal = RequestAutenticado & { esProveedor?: boolean };

/**
 * Rutas que aceptan la DOLAPIKEY de un usuario (vendedor) o la de un acceso de
 * proveedor (llx_integros_usuario_proveedor), como clientesCompletos,
 * configuracionUsuario y enviarMensajePedido de apipos. Primero se busca el
 * usuario; si no hay, se valida como proveedor. Ninguna → 401 { message: 'Unauthenticated.' }.
 * Con `@UsuarioOProveedor()` el controlador recibe el usuario, o null si es un proveedor.
 */
@Injectable()
export class VendedorOProveedorGuard implements CanActivate {
  constructor(
    private readonly apiKeys: ApiKeyService,
    private readonly proveedores: AccesosProveedorService,
  ) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const req = contexto.switchToHttp().getRequest<RequestPortal>();
    const valor = req.headers[HEADER_DOLAPIKEY];
    const apiKey = typeof valor === 'string' ? valor : '';
    const usuario = apiKey === '' ? null : await this.apiKeys.usuarioPorApiKey(apiKey);
    if (usuario) {
      req.usuario = usuario;
      return true;
    }
    if (await this.proveedores.apiKeyValida(apiKey)) {
      req.esProveedor = true;
      return true;
    }
    throw new UnauthorizedException('Unauthenticated.');
  }
}

/** Usuario de la DOLAPIKEY, o null si la DOLAPIKEY es de un proveedor (ver VendedorOProveedorGuard). */
export const UsuarioOProveedor = createParamDecorator(
  (_dato: unknown, contexto: ExecutionContext): UsuarioAutenticado | null =>
    contexto.switchToHttp().getRequest<RequestPortal>().usuario ?? null,
);
