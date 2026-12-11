export { CorreoModule } from './correo.module.js';
export {
  type CorreoEncolado,
  CorreoService,
  type EnvioCorreo,
  type AvanceLote,
  type ListadoEnvios,
  LOTE_VALIDO,
  type NuevoCorreo,
  separarCorreos,
  textoAHtml,
} from './correo.service.js';
export {
  type DocumentoCorreo,
  EnvioDocumentoService,
  type EnvioDocumentoEntrada,
  type PreparacionCorreo,
} from './envio-documento.service.js';
export { ESTADOS_ENVIO, type EstadoEnvio } from './envios-correo.repositorio.js';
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
export {
  type CorreoCompuesto,
  type EstadoPlantillas,
  type PlantillaCorreo,
  PlantillasCorreoService,
} from './plantillas-correo.service.js';
export { aplicarVariables, type VariableCorreo, variablesDe } from './variables-correo.js';
export { type ComprobanteParaCorreo, documentoCorreoComprobante } from './comprobante-correo.js';
export { fechaCorreo, pesosCorreo } from './formatos-correo.js';
