/** API pública del dominio facturación. */
export { FacturacionModule } from './facturacion.module.js';
export {
  type CuentaBancaria,
  type FacturaPos,
  FacturasPosService,
  type FiltroFacturasPos,
} from './facturas-pos.service.js';
export { type RespuestaVentaPos, VentaPosService } from './venta-pos.service.js';
export { CarteraService, type FacturaCartera } from './cartera.service.js';
export {
  CotizacionesService,
  type FuentesCotizacion,
  type PrecioListaUno,
  type UsuarioVisible,
} from './cotizaciones.service.js';
export {
  type DomicilioPos,
  DomiciliosService,
  type NombresDeUsuarios,
} from './domicilios.service.js';
export {
  type RespuestaTransaccionDatafono,
  TransaccionesDatafonoService,
} from './transacciones-datafono.service.js';
