import { ControlHorarioService } from './control-horario.service.js';
import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ControlTiempoModule } from '@erp/domain/control-tiempo';
import { NominaModule } from '@erp/domain/nomina';
import { ControlAccesoRepositorio } from './control-acceso.repositorio.js';
import { ControlAccesoService } from './control-acceso.service.js';
import { HorariosUsuarioRepositorio } from './horarios-usuario.repositorio.js';
import { HorariosUsuarioService } from './horarios-usuario.service.js';
import { PerfilesHorarioRepositorio } from './perfiles-horario.repositorio.js';
import { PerfilesHorarioService } from './perfiles-horario.service.js';

/** Dominio control de acceso: IPs autorizadas, horarios y registro (custom/integrosac). */
@Module({
  imports: [ConfiguracionModule, ControlTiempoModule, NominaModule],
  providers: [
    ControlAccesoRepositorio,
    ControlAccesoService,
    ControlHorarioService,
    PerfilesHorarioRepositorio,
    PerfilesHorarioService,
    HorariosUsuarioRepositorio,
    HorariosUsuarioService,
  ],
  exports: [
    ControlAccesoService,
    ControlHorarioService,
    PerfilesHorarioService,
    HorariosUsuarioService,
  ],
})
export class ControlAccesoModule {}
