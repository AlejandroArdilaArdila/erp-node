/** API pública del dominio fabricación. */
export { FabricacionModule } from './fabricacion.module.js';
export {
  type AvisoCosto,
  type CalculoLinea,
  calcularCostoLista,
  type CostoLista,
  type OrigenCosto,
} from './costo-lista.js';
export type { ListaMaterialesFila } from './listas-materiales.repositorio.js';
export {
  type FichaListaMateriales,
  type LineaListaMateriales,
  ListasMaterialesService,
} from './listas-materiales.service.js';
