import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { SolicitudesViaticoRepositorio } from './solicitudes-viatico.repositorio.js';
import { SolicitudesViaticoService } from './solicitudes-viatico.service.js';
import { ViaticosRepositorio } from './viaticos.repositorio.js';
import { ViaticosService } from './viaticos.service.js';

/** Dominio viáticos: solicitudes, gastos y documentos contables de custom/gastosviaticos. */
@Module({
  imports: [ConfiguracionModule],
  providers: [
    ViaticosRepositorio,
    ViaticosService,
    SolicitudesViaticoRepositorio,
    SolicitudesViaticoService,
  ],
  exports: [ViaticosService, SolicitudesViaticoService],
})
export class ViaticosModule {}
