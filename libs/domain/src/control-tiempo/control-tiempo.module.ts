import { Module } from '@nestjs/common';
import { RegistrosTiempoRepositorio } from './registros-tiempo.repositorio.js';
import { RegistrosTiempoService } from './registros-tiempo.service.js';

/** Dominio Control de tiempo (módulo integrostime de Dolibarr). */
@Module({
  providers: [RegistrosTiempoRepositorio, RegistrosTiempoService],
  exports: [RegistrosTiempoService],
})
export class ControlTiempoModule {}
