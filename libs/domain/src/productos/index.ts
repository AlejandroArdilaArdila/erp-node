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
export { CatalogoPosService } from './catalogo-pos.service.js';
export { PromocionesService } from './promociones.service.js';
export {
  contabilizadorHttp,
  type ContabilizarMovimiento,
  RegistroProductosService,
} from './registro-productos.service.js';
export { ProductosClienteService } from './productos-cliente.service.js';
export { PreciosEventoService } from './precios-evento.service.js';
