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
import { ResumenVentasRepositorio } from './ventas/resumen-ventas.repositorio.js';
import { ResumenVentasService } from './ventas/resumen-ventas.service.js';
import { VentasProductosRepositorio } from './ventas/ventas-productos.repositorio.js';
import { VentasProductosService } from './ventas/ventas-productos.service.js';
import { VentasClienteRepositorio } from './ventas/ventas-cliente.repositorio.js';
import { VentasClienteService } from './ventas/ventas-cliente.service.js';
import { VentasProductosMesRepositorio } from './ventas/ventas-productos-mes.repositorio.js';
import { VentasProductosMesService } from './ventas/ventas-productos-mes.service.js';
import { AjustesSalidaRepositorio } from './inventario/ajustes-salida.repositorio.js';
import { InformesInventarioService } from './inventario/informes-inventario.service.js';
import { InventarioRepositorio } from './inventario/inventario.repositorio.js';
import { MercanciaAgotadaRepositorio } from './inventario/mercancia-agotada.repositorio.js';
import { ReabastecimientoRepositorio } from './inventario/reabastecimiento.repositorio.js';
import { ConfigInformesRepositorio } from './costos/config-informes.repositorio.js';
import { ConfigInformesService } from './costos/config-informes.service.js';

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
    ResumenVentasRepositorio,
    ResumenVentasService,
    ConfigInformesRepositorio,
    ConfigInformesService,
    VentasProductosRepositorio,
    VentasProductosService,
    VentasClienteRepositorio,
    VentasClienteService,
    VentasProductosMesRepositorio,
    VentasProductosMesService,
    MercanciaAgotadaRepositorio,
    ReabastecimientoRepositorio,
    AjustesSalidaRepositorio,
    InventarioRepositorio,
    InformesInventarioService,
  ],
  exports: [
    DashboardsService,
    ConsultasDinamicasService,
    TableroService,
    NotificacionesService,
    ResumenVentasService,
    VentasProductosService,
    VentasClienteService,
    VentasProductosMesService,
    InformesInventarioService,
  ],
})
export class InformesModule {}
