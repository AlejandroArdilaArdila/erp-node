import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ConsultasDinamicasRepositorio } from './consultas-dinamicas.repositorio.js';
import { ConsultasDinamicasService } from './consultas-dinamicas.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { DashboardsRepositorio } from './dashboards.repositorio.js';
import { DashboardsService } from './dashboards.service.js';
import { TableroRepositorio } from './tablero/tablero.repositorio.js';
import { TableroService } from './tablero/tablero.service.js';

/** Dominio informes: dashboards dinámicos, consultas y el tablero de inicio de la aplicación web. */
@Module({
  imports: [AuthModule, ConfiguracionModule],
  providers: [
    DashboardsRepositorio,
    DashboardsService,
    ConsultasDinamicasRepositorio,
    ConsultasDinamicasService,
    TableroRepositorio,
    TableroService,
  ],
  exports: [DashboardsService, ConsultasDinamicasService, TableroService],
})
export class InformesModule {}
