import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { InventarioModule } from '@erp/domain/inventario';
import { ConfiguracionController } from './configuracion.controller.js';
import { ConfiguracionGeneralWebController } from './configuracion-general-web.controller.js';
import { ImagenesController } from './imagenes.controller.js';

@Module({
  imports: [AuthModule, ConfiguracionModule, InventarioModule],
  controllers: [ConfiguracionController, ImagenesController, ConfiguracionGeneralWebController],
})
export class ConfiguracionHttpModule {}
