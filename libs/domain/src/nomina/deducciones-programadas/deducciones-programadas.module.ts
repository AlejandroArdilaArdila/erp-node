import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { DeduccionesProgramadasRepositorio } from './deducciones-programadas.repositorio.js';
import { DeduccionesProgramadasService } from './deducciones-programadas.service.js';

/**
 * Módulo pequeño (sin el resto de Nómina) para que otros dominios programen deducciones por
 * cuotas sin depender de todo NominaModule.
 */
@Module({
  imports: [ConfiguracionModule],
  providers: [DeduccionesProgramadasRepositorio, DeduccionesProgramadasService],
  exports: [DeduccionesProgramadasService],
})
export class DeduccionesProgramadasModule {}
