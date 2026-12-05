/** API pública del dominio informes. */
export {
  type DashboardDetalleLegado,
  type DashboardListadoLegado,
  DashboardsService,
  idDeRuta,
} from './dashboards.service.js';
export { InformesModule } from './informes.module.js';
export { ConsultasDinamicasService } from './consultas-dinamicas.service.js';
export {
  CLAVES_WIDGET,
  type ClaveWidget,
  NO_MIGRADOS,
  TableroService,
  type WidgetCatalogo,
  WIDGETS,
} from './tablero/tablero.service.js';
export { PERIODOS, type Periodo } from './tablero/periodos.js';
export { COLORES_TABLERO, type ColorTablero } from './tablero/preferencias.js';
export { type Aviso, NotificacionesService } from './notificaciones.service.js';
export { ResumenVentasService } from './ventas/resumen-ventas.service.js';
export type { ResumenVentasFila } from './ventas/resumen-ventas.repositorio.js';
export {
  type ConfigCostoVentasProductos,
  VentasProductosService,
} from './ventas/ventas-productos.service.js';
export type {
  TotalesVentasProductos,
  VentaProductoFila,
} from './ventas/ventas-productos.repositorio.js';
export { VentasClienteService } from './ventas/ventas-cliente.service.js';
export type {
  FacturaDeFilaCliente,
  TotalesVentasCliente,
  VentaClienteFila,
} from './ventas/ventas-cliente.repositorio.js';
export {
  type ConfigCostoVentasProductosMes,
  VentasProductosMesService,
} from './ventas/ventas-productos-mes.service.js';
export type {
  DiaVentaProductoMes,
  TotalesVentasProductosMes,
  VentaProductoMesFila,
} from './ventas/ventas-productos-mes.repositorio.js';
export {
  type ConfigCostoInventario,
  InformesInventarioService,
} from './inventario/informes-inventario.service.js';
export type { InventarioFila, TotalesInventario } from './inventario/inventario.repositorio.js';
export type { MercanciaAgotadaFila } from './inventario/mercancia-agotada.repositorio.js';
export type { ReabastecimientoFila } from './inventario/reabastecimiento.repositorio.js';
export type {
  AjusteSalidaFila,
  TotalesAjustesSalida,
} from './inventario/ajustes-salida.repositorio.js';
