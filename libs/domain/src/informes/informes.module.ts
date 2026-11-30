import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ConsultasDinamicasRepositorio } from './consultas-dinamicas.repositorio.js';
import { ConsultasDinamicasService } from './consultas-dinamicas.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { DashboardsRepositorio } from './dashboards.repositorio.js';
import { DashboardsService } from './dashboards.service.js';

/** Dominio informes: dashboards dinámicos y consultas. Por ahora, el listado y detalle de dashboards. */
@Module({
  imports: [AuthModule, ConfiguracionModule],
  providers: [
    DashboardsRepositorio,
    DashboardsService,
    ConsultasDinamicasRepositorio,
    ConsultasDinamicasService,
  ],
  exports: [DashboardsService, ConsultasDinamicasService],
})
export class InformesModule {}
