/** API pública del dominio bancos. */
export { BancosModule } from './bancos.module.js';
export {
  CAMPOS_BANCO,
  type CuentaFila,
  type FichaCuenta,
  type MovimientoCuenta,
} from './bancos-web.repositorio.js';
export { BancosWebService, descripcionMovimiento } from './bancos-web.service.js';
