import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { BloqueosPeriodosWebController } from './bloqueos-periodos-web.controller.js';

@Module({
  imports: [AuthModule, ContabilidadModule],
  controllers: [BloqueosPeriodosWebController],
})
export class ContabilidadHttpModule {}
