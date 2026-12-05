/** API pública del dominio bancos. */
export { BancosModule } from './bancos.module.js';
export {
  CAMPOS_BANCO,
  type CuentaFila,
  type FichaCuenta,
  type MovimientoCuenta,
} from './bancos-web.repositorio.js';
export { BancosWebService, descripcionMovimiento } from './bancos-web.service.js';
export { BancosEdicionService, ETIQUETA_SALDO_INICIAL } from './bancos-edicion.service.js';
export { MEDIOS_PAGO_DIAN } from './bancos-auditoria.js';
