import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ControlTiempoModule } from '@erp/domain/control-tiempo';
import { RegistrosTiempoWebController } from './registros-tiempo-web.controller.js';

@Module({
  imports: [AuthModule, ControlTiempoModule],
  controllers: [RegistrosTiempoWebController],
})
export class ControlTiempoHttpModule {}
