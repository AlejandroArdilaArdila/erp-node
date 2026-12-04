import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import { BloqueosPeriodosService } from './bloqueos-periodos.service.js';
import { OperacionBloqueosService } from './operacion-bloqueos.service.js';
import { RevisionCierreRepositorio } from './revision-cierre.repositorio.js';
import { RevisionCierreService } from './revision-cierre.service.js';
import { TrabajosBloqueosService } from './trabajos-bloqueos.service.js';

/**
 * Dominio contabilidad: bloqueos de periodos contables (llx_integros_periodo_bloqueo*). El libro
 * contable (llx_integros_accounting_bookkeeping) lo escribe todavía `facturacion` y `pos`; aquí
 * se cuentan sus controles (triggers) y se lee para las fotos y la revisión del cierre.
 */
@Module({
  imports: [AuthModule, ConfiguracionModule],
  providers: [
    BloqueosPeriodosRepositorio,
    BloqueosPeriodosService,
    RevisionCierreRepositorio,
    RevisionCierreService,
    OperacionBloqueosService,
    TrabajosBloqueosService,
  ],
  exports: [BloqueosPeriodosService, OperacionBloqueosService],
})
export class ContabilidadModule {}
