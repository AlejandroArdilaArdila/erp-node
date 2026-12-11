/** API pública del dominio inventario. */
export { AlmacenesService, type SucursalLegado } from './almacenes.service.js';
export { InventarioModule } from './inventario.module.js';
export { type MovimientoStock, MovimientosStockService } from './movimientos-stock.service.js';
export { type PermisoToma, TomaFisicaService, type UsuarioToma } from './toma-fisica.service.js';
// Stock y almacenes de la aplicación web (grillas).
export type {
  BodegaFila,
  ExistenciaFila,
  LoteDisponible,
  MovimientoFila,
  ProductoParaDocumento,
} from './consulta-stock.repositorio.js';
export {
  ConsultaStockService,
  type KardexProducto,
  type ResumenStock,
} from './consulta-stock.service.js';
export type { Kardex, RenglonKardex, Saldo } from './kardex.js';
// Ficha de bodega y traslados internos de la aplicación web.
export type { BodegaGuardada, DatosBodega } from './bodegas.repositorio.js';
export { BodegasService, type FichaBodega } from './bodegas.service.js';
export type { LineaTraslado, TrasladoFila } from './traslados.repositorio.js';
export { type TrasladoHecho, TrasladosService } from './traslados.service.js';
// Toma física con concepto de la aplicación web.
export type { LineaToma, TomaFila } from './toma-web.repositorio.js';
export { type TienePermisoToma, TomaWebService } from './toma-web.service.js';
