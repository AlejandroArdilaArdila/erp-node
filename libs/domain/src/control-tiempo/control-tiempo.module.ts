import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { NominaModule } from '@erp/domain/nomina';
import { HorariosTiempoRepositorio } from './horarios-tiempo.repositorio.js';
import { HorariosTiempoService } from './horarios-tiempo.service.js';
import { MiJornadaRepositorio } from './mi-jornada.repositorio.js';
import { MiJornadaService } from './mi-jornada.service.js';
import { RegistrosTiempoRepositorio } from './registros-tiempo.repositorio.js';
import { RegistrosTiempoService } from './registros-tiempo.service.js';

/** Dominio Control de tiempo (módulo integrostime de Dolibarr). */
@Module({
  imports: [ConfiguracionModule, NominaModule],
  providers: [
    RegistrosTiempoRepositorio,
    RegistrosTiempoService,
    HorariosTiempoRepositorio,
    HorariosTiempoService,
    MiJornadaRepositorio,
    MiJornadaService,
  ],
  exports: [RegistrosTiempoService, HorariosTiempoService, MiJornadaService],
})
export class ControlTiempoModule {}
