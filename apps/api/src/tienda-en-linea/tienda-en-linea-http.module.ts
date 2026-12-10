import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { CategoriasModule } from '@erp/domain/categorias';
import { TiendaEnLineaModule } from '@erp/domain/tienda-en-linea';
import { CategoriasTiendaWebController } from './categorias-tienda-web.controller.js';
import { ClientesTiendaWebController } from './clientes-tienda-web.controller.js';
import { ConfigTiendaWebController } from './config-tienda-web.controller.js';
import { ProductosTiendaWebController } from './productos-tienda-web.controller.js';
import { PromocionesTiendaWebController } from './promociones-tienda-web.controller.js';

@Module({
  imports: [AuthModule, CategoriasModule, TiendaEnLineaModule],
  controllers: [
    ProductosTiendaWebController,
    ClientesTiendaWebController,
    PromocionesTiendaWebController,
    ConfigTiendaWebController,
    CategoriasTiendaWebController,
  ],
})
export class TiendaEnLineaHttpModule {}
