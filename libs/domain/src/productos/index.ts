/** API pública del dominio productos. */
export { type CategoriaLegado, CategoriasService } from './categorias.service.js';
export {
  type CodigoOperativoLegado,
  CodigosOperativosService,
} from './codigos-operativos.service.js';
export { ProductosModule } from './productos.module.js';
export {
  type PrecioVigente,
  type ProductoDeFactura,
  type ProductoPuntosLegado,
  ProductosService,
  type ServiciosCorresponsalLegado,
} from './productos.service.js';
export { ResumenCierreProductosService } from './resumen-cierre-productos.service.js';
export { CatalogoPosService } from './catalogo-pos.service.js';
export { PromocionesService } from './promociones.service.js';
export {
  CAMPOS_PROMOCION,
  type EstadoPromocion,
  type PromocionFila,
} from './promociones-web.repositorio.js';
export { type FichaPromocionWeb, PromocionesWebService } from './promociones-web.service.js';
export { PromocionesEstadoService } from './promociones-estado.service.js';
export {
  type OpcionesFormularioPromocion,
  PromocionesParametrosService,
} from './promociones-parametros.service.js';
export {
  PromocionesProductosService,
  type ResultadoProductos,
} from './promociones-productos.service.js';
export type { ProductoBuscado } from './promociones-productos.repositorio.js';
export {
  contabilizadorHttp,
  type ContabilizarMovimiento,
  RegistroProductosService,
} from './registro-productos.service.js';
export { ProductosClienteService } from './productos-cliente.service.js';
export { PreciosEventoService } from './precios-evento.service.js';
// Listado de productos de la aplicación web (grilla).
export {
  CAMPOS_PRODUCTO,
  type CampoProducto,
  type ProductoFila,
} from './listado-productos.repositorio.js';
export { ListadoProductosService } from './listado-productos.service.js';
// Ficha de productos de la aplicación web.
export type { DatosProducto, ProductoFicha } from './ficha-producto.repositorio.js';
export {
  type CatalogosProducto,
  type EliminableProducto,
  FichaProductoService,
  type PreciosProducto,
  redondearPrecioConIva,
} from './ficha-producto.service.js';
export { PestanasProductoService, type TienePermisoProducto } from './pestanas-producto.service.js';
export type {
  CategoriaPromocion,
  CualTerceros,
  TerceroPromocion,
} from './promociones-terceros.repositorio.js';
export {
  cualTerceros,
  PromocionesTercerosService,
  type ResultadoTerceros,
} from './promociones-terceros.service.js';
export { CambiosPrecioService } from './cambios-precio.service.js';
export {
  CAMPOS_CAMBIO_PRECIO,
  type CambioPrecioFila,
  type CampoCambioPrecio,
} from './cambios-precio.repositorio.js';
