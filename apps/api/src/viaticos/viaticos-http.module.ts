import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ViaticosModule } from '@erp/domain/viaticos';
import { ConfiguracionViaticosWebController } from './configuracion-viaticos-web.controller.js';
import { ViaticosWebController } from './viaticos-web.controller.js';

@Module({
  imports: [AuthModule, ViaticosModule],
  controllers: [ConfiguracionViaticosWebController, ViaticosWebController],
})
export class ViaticosHttpModule {}
