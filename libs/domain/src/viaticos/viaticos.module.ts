import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { DocumentosModule } from '@erp/domain/documentos';
import { GastosViaticoRepositorio } from './gastos-viatico.repositorio.js';
import { GastosViaticoService } from './gastos-viatico.service.js';
import { SoportesGastoArchivos } from './soportes-gasto.archivos.js';
import { SolicitudesViaticoRepositorio } from './solicitudes-viatico.repositorio.js';
import { SolicitudesViaticoService } from './solicitudes-viatico.service.js';
import { ViaticosRepositorio } from './viaticos.repositorio.js';
import { ViaticosService } from './viaticos.service.js';

/** Dominio viáticos: solicitudes, gastos y documentos contables de custom/gastosviaticos. */
@Module({
  imports: [ConfiguracionModule, DocumentosModule],
  providers: [
    ViaticosRepositorio,
    ViaticosService,
    SolicitudesViaticoRepositorio,
    SolicitudesViaticoService,
    GastosViaticoRepositorio,
    GastosViaticoService,
    SoportesGastoArchivos,
  ],
  exports: [ViaticosService, SolicitudesViaticoService, GastosViaticoService],
})
export class ViaticosModule {}
