import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ControlTiempoModule } from '@erp/domain/control-tiempo';
import { HorariosTiempoWebController } from './horarios-tiempo-web.controller.js';
import { LectorConfigWebController } from './lector-config-web.controller.js';
import { LectorWebController } from './lector-web.controller.js';
import { MiJornadaWebController } from './mi-jornada-web.controller.js';
import { RegistrosTiempoWebController } from './registros-tiempo-web.controller.js';

@Module({
  imports: [AuthModule, ControlTiempoModule],
  controllers: [
    RegistrosTiempoWebController,
    HorariosTiempoWebController,
    MiJornadaWebController,
    LectorConfigWebController,
    LectorWebController,
  ],
})
export class ControlTiempoHttpModule {}
