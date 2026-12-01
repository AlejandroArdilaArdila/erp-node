/** API pública del dominio inventario. */
export { AlmacenesService, type SucursalLegado } from './almacenes.service.js';
export { InventarioModule } from './inventario.module.js';
export { type MovimientoStock, MovimientosStockService } from './movimientos-stock.service.js';
export { type PermisoToma, TomaFisicaService, type UsuarioToma } from './toma-fisica.service.js';
// Stock y almacenes de la aplicación web (grillas).
export type { BodegaFila, ExistenciaFila, MovimientoFila } from './consulta-stock.repositorio.js';
export { ConsultaStockService, type ResumenStock } from './consulta-stock.service.js';
