import { LimiteSolicitudesGuard } from '@erp/shared';
import { ConsultasDinamicasController } from './consultas-dinamicas.controller.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { InformesModule } from '@erp/domain/informes';
import { DashboardsController } from './dashboards.controller.js';

@Module({
  imports: [AuthModule, InformesModule],
  controllers: [DashboardsController, ConsultasDinamicasController],
  providers: [LimiteSolicitudesGuard],
})
export class InformesHttpModule {}
