export { CorreoModule } from './correo.module.js';
export {
  type ConexionVisible,
  type CuentaCorreo,
  CuentasCorreoService,
  type EstadoCorreo,
} from './cuentas-correo.service.js';
export type { CuentaCorreoFila } from './cuentas-correo.repositorio.js';
export type { AdjuntoCorreo, MensajeCorreo } from './proveedores/mensaje.js';
export { ErrorCorreo } from './proveedores/proveedores.js';
export {
  correoValido,
  NOMBRE_PROVEEDOR,
  type ProveedorCorreo,
  TIPOS_CORREO,
  type TipoCorreo,
} from './tipos-correo.js';
