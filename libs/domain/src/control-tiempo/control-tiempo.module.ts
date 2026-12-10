import { Module } from '@nestjs/common';
import { HorariosTiempoRepositorio } from './horarios-tiempo.repositorio.js';
import { HorariosTiempoService } from './horarios-tiempo.service.js';
import { RegistrosTiempoRepositorio } from './registros-tiempo.repositorio.js';
import { RegistrosTiempoService } from './registros-tiempo.service.js';

/** Dominio Control de tiempo (módulo integrostime de Dolibarr). */
@Module({
  providers: [
    RegistrosTiempoRepositorio,
    RegistrosTiempoService,
    HorariosTiempoRepositorio,
    HorariosTiempoService,
  ],
  exports: [RegistrosTiempoService, HorariosTiempoService],
})
export class ControlTiempoModule {}
