/** API pública del dominio bodega (integrosewm). */
export { BodegaModule } from './bodega.module.js';
export {
  type AlmacenBodega,
  BodegaService,
  permisoBodega,
  type TienePermisoBodega,
  type VistaBodega,
} from './bodega.service.js';
export {
  type CategoriaRack,
  type LadoRack,
  type PasilloFila,
  type RackFila,
} from './bodega.repositorio.js';
