import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import { BloqueosPeriodosService } from './bloqueos-periodos.service.js';

/**
 * Dominio contabilidad: bloqueos de periodos contables (llx_integros_periodo_bloqueo*). El libro
 * contable (llx_integros_accounting_bookkeeping) lo escribe todavía `facturacion` y `pos`; aquí
 * solo se cuentan sus controles (triggers).
 */
@Module({
  imports: [AuthModule, ConfiguracionModule],
  providers: [BloqueosPeriodosRepositorio, BloqueosPeriodosService],
  exports: [BloqueosPeriodosService],
})
export class ContabilidadModule {}
