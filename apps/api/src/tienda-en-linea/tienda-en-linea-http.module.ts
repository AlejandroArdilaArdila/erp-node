import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { TiendaEnLineaModule } from '@erp/domain/tienda-en-linea';
import { ProductosTiendaWebController } from './productos-tienda-web.controller.js';

@Module({
  imports: [AuthModule, TiendaEnLineaModule],
  controllers: [ProductosTiendaWebController],
})
export class TiendaEnLineaHttpModule {}
