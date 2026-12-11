/** API pública del dominio terceros. */
export { TercerosModule, TercerosService } from './terceros.module.js';
export type { ProveedorAsignado, TerceroParaDocumento } from './terceros.repositorio.js';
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
// Ficha de terceros de la aplicación web.
export type { DatosTercero, OpcionTercero, TerceroFicha } from './ficha-tercero.repositorio.js';
export {
  type CatalogosTercero,
  type EliminableTercero,
  FichaTerceroService,
  type TerceroVista,
} from './ficha-tercero.service.js';
export type { ContactoFicha, DatosContacto } from './contactos-tercero.repositorio.js';
export {
  type CatalogosContacto,
  ContactosTerceroService,
  type EliminableContacto,
} from './contactos-tercero.service.js';
export type { ClienteDatos, DatosCliente } from './cliente-tercero.repositorio.js';
export {
  type CatalogosCliente,
  ClienteTerceroService,
  type VistaCliente,
} from './cliente-tercero.service.js';
export type { EventoTercero } from './ficha-tercero.repositorio.js';
export { PestanasTerceroService, type TienePermisoTercero } from './pestanas-tercero.service.js';
export type { DatosProveedor, ProveedorDatos } from './proveedor-tercero.repositorio.js';
export { ProveedorTerceroService, type VistaProveedor } from './proveedor-tercero.service.js';
export type { CuentaTercero, DatosCuenta } from './cuentas-tercero.repositorio.js';
export { CuentasTerceroService } from './cuentas-tercero.service.js';
// Qué terceros ve cada usuario (societe.client.voir / comerciales).
export { AccesoTercerosService } from './acceso-terceros.service.js';
export { soloTercerosDelComercial } from './acceso-terceros.repositorio.js';
