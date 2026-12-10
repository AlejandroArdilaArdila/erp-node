import { Module } from '@nestjs/common';
import { MotorEgresosModule } from '@erp/domain/compras';
import { MotorRecibosCajaModule } from '@erp/domain/facturacion';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { DocumentosModule } from '@erp/domain/documentos';
import { DeduccionesProgramadasModule } from '@erp/domain/nomina';
import { GastosViaticoRepositorio } from './gastos-viatico.repositorio.js';
import { GastosViaticoService } from './gastos-viatico.service.js';
import { CobroNominaViaticoService } from './cobro-nomina-viatico.service.js';
import { ConfiguracionViaticoService } from './configuracion-viatico.service.js';
import { LegalizacionViaticoService } from './legalizacion-viatico.service.js';
import { PagosViaticoRepositorio } from './pagos-viatico.repositorio.js';
import { PagosViaticoService } from './pagos-viatico.service.js';
import { SoportesGastoArchivos } from './soportes-gasto.archivos.js';
import { SolicitudesViaticoRepositorio } from './solicitudes-viatico.repositorio.js';
import { SolicitudesViaticoService } from './solicitudes-viatico.service.js';
import { ViaticosRepositorio } from './viaticos.repositorio.js';
import { ViaticosService } from './viaticos.service.js';

/** Dominio viáticos: solicitudes, gastos y documentos contables de custom/gastosviaticos. */
@Module({
  imports: [
    ConfiguracionModule,
    ContabilidadModule,
    DeduccionesProgramadasModule,
    DocumentosModule,
    MotorEgresosModule,
    MotorRecibosCajaModule,
  ],
  providers: [
    ViaticosRepositorio,
    ViaticosService,
    SolicitudesViaticoRepositorio,
    SolicitudesViaticoService,
    GastosViaticoRepositorio,
    GastosViaticoService,
    SoportesGastoArchivos,
    PagosViaticoRepositorio,
    PagosViaticoService,
    LegalizacionViaticoService,
    CobroNominaViaticoService,
    ConfiguracionViaticoService,
  ],
  exports: [
    ViaticosService,
    SolicitudesViaticoService,
    GastosViaticoService,
    PagosViaticoService,
    LegalizacionViaticoService,
    CobroNominaViaticoService,
    ConfiguracionViaticoService,
  ],
})
export class ViaticosModule {}
