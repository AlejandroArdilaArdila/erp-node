import { Module } from '@nestjs/common';
import { BoletosRepositorio } from './boletos.repositorio.js';
import { BoletosService } from './boletos.service.js';
import { SorteosRepositorio } from './sorteos.repositorio.js';
import { SorteosService } from './sorteos.service.js';

/** Dominio sorteos: sorteos del POS y boletos de participación. */
@Module({
  providers: [SorteosRepositorio, SorteosService, BoletosRepositorio, BoletosService],
  exports: [SorteosService, BoletosService],
})
export class SorteosModule {}
