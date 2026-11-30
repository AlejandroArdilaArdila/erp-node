/** API pública del dominio terceros. */
export { TercerosModule, TercerosService } from './terceros.module.js';
export type { ProveedorAsignado } from './terceros.repositorio.js';
export { type ClienteLegado, ClientesService } from './clientes.service.js';
export {
  type GuardarClienteLegado,
  RegistroClientesService,
  tipoDocumentoDolibarr,
} from './registro-clientes.service.js';
export {
  CarteraClientesService,
  type FacturasPendientesLegado,
} from './cartera-clientes.service.js';
export { type PuntosDeFactura, PuntosService, type RedencionLegado } from './puntos.service.js';
export { AccesosProveedorService, type RespuestaProveedor } from './accesos-proveedor.service.js';
export { ClientesCompletosService } from './clientes-completos.service.js';
export { MensajePedidoService, type RespuestaMensaje } from './mensaje-pedido.service.js';
// Listado de terceros de la aplicación web (grilla).
export {
  CAMPOS_TERCERO,
  type CampoTercero,
  type ConsultaTerceros,
  type FiltroTerceros,
  NATURALEZAS,
  OPERADORES,
  type Operador,
  type TerceroFila,
} from './listado-terceros.repositorio.js';
export { ListadoTercerosService, MAX_FILAS } from './listado-terceros.service.js';
