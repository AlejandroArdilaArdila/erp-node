import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { BloqueosPeriodosWebController } from './bloqueos-periodos-web.controller.js';
import { InformacionTributariaWebController } from './informacion-tributaria-web.controller.js';
import { RegistrosContablesWebController } from './registros-contables-web.controller.js';

@Module({
  imports: [AuthModule, ContabilidadModule],
  controllers: [
    BloqueosPeriodosWebController,
    RegistrosContablesWebController,
    InformacionTributariaWebController,
  ],
})
export class ContabilidadHttpModule {}
