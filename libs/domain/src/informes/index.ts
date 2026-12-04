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
