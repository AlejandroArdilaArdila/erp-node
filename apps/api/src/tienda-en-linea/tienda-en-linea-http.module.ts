import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { TiendaEnLineaModule } from '@erp/domain/tienda-en-linea';
import { ClientesTiendaWebController } from './clientes-tienda-web.controller.js';
import { ConfigTiendaWebController } from './config-tienda-web.controller.js';
import { ProductosTiendaWebController } from './productos-tienda-web.controller.js';
import { PromocionesTiendaWebController } from './promociones-tienda-web.controller.js';

@Module({
  imports: [AuthModule, TiendaEnLineaModule],
  controllers: [
    ProductosTiendaWebController,
    ClientesTiendaWebController,
    PromocionesTiendaWebController,
    ConfigTiendaWebController,
  ],
})
export class TiendaEnLineaHttpModule {}
