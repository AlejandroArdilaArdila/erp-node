import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { CorreoModule } from '@erp/domain/correo';
import { NominaModule } from '@erp/domain/nomina';
import { HorasExtraJornadaRepositorio } from './horas-extra-jornada.repositorio.js';
import { HorasExtraJornadaService } from './horas-extra-jornada.service.js';
import { FotosLector } from './lector-fotos.archivos.js';
import { LectorConfigService } from './lector-config.service.js';
import { LectorRepositorio } from './lector.repositorio.js';
import { LectorService } from './lector.service.js';
import { HorariosTiempoRepositorio } from './horarios-tiempo.repositorio.js';
import { HorariosTiempoService } from './horarios-tiempo.service.js';
import { MiJornadaRepositorio } from './mi-jornada.repositorio.js';
import { MiJornadaService } from './mi-jornada.service.js';
import { RegistrosTiempoRepositorio } from './registros-tiempo.repositorio.js';
import { RegistrosTiempoService } from './registros-tiempo.service.js';

/** Dominio Control de tiempo (módulo integrostime de Dolibarr). */
@Module({
  imports: [ConfiguracionModule, CorreoModule, NominaModule],
  providers: [
    RegistrosTiempoRepositorio,
    RegistrosTiempoService,
    HorariosTiempoRepositorio,
    HorariosTiempoService,
    MiJornadaRepositorio,
    MiJornadaService,
    HorasExtraJornadaRepositorio,
    HorasExtraJornadaService,
    LectorRepositorio,
    FotosLector,
    LectorService,
    LectorConfigService,
  ],
  exports: [
    RegistrosTiempoService,
    HorariosTiempoService,
    MiJornadaService,
    HorasExtraJornadaService,
    LectorService,
    LectorConfigService,
  ],
})
export class ControlTiempoModule {}
