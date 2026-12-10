import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ViaticosRepositorio } from './viaticos.repositorio.js';
import { ViaticosService } from './viaticos.service.js';

/** Dominio viáticos: solicitudes, gastos y documentos contables de custom/gastosviaticos. */
@Module({
  imports: [ConfiguracionModule],
  providers: [ViaticosRepositorio, ViaticosService],
  exports: [ViaticosService],
})
export class ViaticosModule {}
