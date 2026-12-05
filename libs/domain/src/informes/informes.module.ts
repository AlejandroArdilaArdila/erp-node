import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ConsultasDinamicasRepositorio } from './consultas-dinamicas.repositorio.js';
import { ConsultasDinamicasService } from './consultas-dinamicas.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { TiempoRealModule } from '@erp/domain/tiempo-real';
import { DashboardsRepositorio } from './dashboards.repositorio.js';
import { DashboardsService } from './dashboards.service.js';
import { NotificacionesRepositorio } from './notificaciones.repositorio.js';
import { NotificacionesService } from './notificaciones.service.js';
import { TableroRepositorio } from './tablero/tablero.repositorio.js';
import { TableroService } from './tablero/tablero.service.js';

/**
 * Dominio informes: dashboards dinámicos, consultas, el tablero de inicio de la aplicación web y
 * la bandeja de notificaciones (la campana).
 */
@Module({
  imports: [AuthModule, ConfiguracionModule, TiempoRealModule],
  providers: [
    DashboardsRepositorio,
    DashboardsService,
    ConsultasDinamicasRepositorio,
    ConsultasDinamicasService,
    TableroRepositorio,
    TableroService,
    NotificacionesRepositorio,
    NotificacionesService,
  ],
  exports: [DashboardsService, ConsultasDinamicasService, TableroService, NotificacionesService],
})
export class InformesModule {}
