import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ControlAccesoRepositorio } from './control-acceso.repositorio.js';
import { ControlAccesoService } from './control-acceso.service.js';

/** Dominio control de acceso: IPs autorizadas, horarios y registro (custom/integrosac). */
@Module({
  imports: [ConfiguracionModule],
  providers: [ControlAccesoRepositorio, ControlAccesoService],
  exports: [ControlAccesoService],
})
export class ControlAccesoModule {}
