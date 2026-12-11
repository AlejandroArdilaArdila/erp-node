import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ControlAccesoModule } from '@erp/domain/control-acceso';
import { ControlAccesoWebController } from './control-acceso-web.controller.js';

@Module({
  imports: [AuthModule, ControlAccesoModule],
  controllers: [ControlAccesoWebController],
})
export class ControlAccesoHttpModule {}
