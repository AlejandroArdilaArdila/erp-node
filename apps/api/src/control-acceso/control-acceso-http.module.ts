import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ControlAccesoModule } from '@erp/domain/control-acceso';
import { ControlAccesoWebController } from './control-acceso-web.controller.js';
import { HorariosUsuarioWebController } from './horarios-usuario-web.controller.js';
import { PerfilesHorarioWebController } from './perfiles-horario-web.controller.js';

@Module({
  imports: [AuthModule, ControlAccesoModule],
  controllers: [
    ControlAccesoWebController,
    PerfilesHorarioWebController,
    HorariosUsuarioWebController,
  ],
})
export class ControlAccesoHttpModule {}
