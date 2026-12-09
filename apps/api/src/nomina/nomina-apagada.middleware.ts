import { Injectable, NotFoundException, type NestMiddleware } from '@nestjs/common';
import { AppConfig } from '@erp/shared';

/**
 * Apaga las rutas de nómina mientras NOMINA_WEB no esté encendida en el cliente: responden 404
 * como si no existieran, sin pedir sesión ni tocar la base (faltan los permisos de sus tablas).
 */
@Injectable()
export class NominaApagadaMiddleware implements NestMiddleware {
  constructor(private readonly config: AppConfig) {}

  use(_req: unknown, _res: unknown, next: () => void): void {
    if (!this.config.nominaWeb) throw new NotFoundException();
    next();
  }
}
