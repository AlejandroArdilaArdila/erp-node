/** API pública del dominio categorías. */
export { CategoriasModule } from './categorias.module.js';
export type { DatosCategoria, ElementoCategoria } from './categorias-web.repositorio.js';
export {
  type CategoriaWeb,
  CategoriasWebService,
  type EliminableCategoria,
  type FichaCategoria,
  type TienePermisoCategoria,
  type TipoCategoriaWeb,
} from './categorias-web.service.js';
export { CLAVES_TIPO, type ClaveTipoCategoria } from './tipos-categoria.js';
