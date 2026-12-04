/** API pública del dominio compras. */
export { ComprasModule } from './compras.module.js';
export {
  type ColumnaListadoCompras,
  type FichaFacturaProveedorWeb,
  FacturasProveedorService,
  type TienePermisoCompras,
} from './facturas-proveedor.service.js';
export type {
  AlcanceFacturasProveedor,
  EstadoFacturaProveedor,
  FilaListadoFacturaProveedor,
  TipoFacturaProveedor,
} from './facturas-proveedor.repositorio.js';
