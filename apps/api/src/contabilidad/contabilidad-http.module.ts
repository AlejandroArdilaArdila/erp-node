import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { BloqueosPeriodosWebController } from './bloqueos-periodos-web.controller.js';
import { RegistrosContablesWebController } from './registros-contables-web.controller.js';

@Module({
  imports: [AuthModule, ContabilidadModule],
  controllers: [BloqueosPeriodosWebController, RegistrosContablesWebController],
})
export class ContabilidadHttpModule {}
