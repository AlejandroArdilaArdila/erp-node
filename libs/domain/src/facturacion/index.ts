/** API pública del dominio facturación. */
export { FacturacionModule } from './facturacion.module.js';
export {
  type CuentaBancaria,
  type FacturaDeApertura,
  type FacturaPorRefLocal,
  type FacturaPos,
  type FacturaSincronizada,
  FacturasPosService,
  type FiltroFacturasPos,
  type ImpuestoPorTasa,
  type VentaPorProducto,
} from './facturas-pos.service.js';
export { type RespuestaVentaPos, VentaPosService } from './venta-pos.service.js';
export { CarteraService, type FacturaCartera } from './cartera.service.js';
export {
  type DocumentoCliente,
  type ResumenCliente,
  ResumenClienteService,
} from './resumen-cliente.service.js';
export { type ResumenProveedor, ResumenProveedorService } from './resumen-proveedor.service.js';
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
export {
  DetalleFacturaService,
  type FuentesDetalleFactura,
  type ProductoParaDetalle,
  type PuntosParaDetalle,
} from './detalle-factura.service.js';
export { NotasCreditoService } from './notas-credito.service.js';
export {
  type NotaCreditoWebRegistrada,
  NotasCreditoWebService,
  type OpcionesNotaCreditoWeb,
} from './notas-credito-web.service.js';
export { type FuentesListadoFacturas, ListadoFacturasService } from './listado-facturas.service.js';
export { ColaDianService } from './cola-dian.service.js';
export { TransaccionesDianService } from './transacciones-dian.service.js';
export { type DocumentoDian, DocumentoDianService } from './documento-dian.service.js';
export { EnvioFacturaService, type RespuestaEnvio } from './envio-factura.service.js';
export {
  type ConfigFacturador,
  type CorridaDian,
  EnvioDianService,
  type ResultadoDocumento,
  type ResumenEnvioDian,
} from './envio-dian.service.js';
// Facturas de venta de la aplicación web (consulta).
export type {
  FacturaFila,
  FichaFactura,
  ResumenFacturasVenta,
} from './facturas-web.repositorio.js';
export {
  type EnvioDianFactura,
  type FichaFacturaWeb,
  FacturasWebService,
  type TienePermisoFactura,
} from './facturas-web.service.js';
export { FacturasCorreoService } from './facturas-correo.service.js';
export { RecibosCajaDocumentoService } from './recibos-caja-documento.service.js';
// Motor de recibos de caja libres para otros dominios (viáticos), dentro de su transacción.
export { MotorRecibosCajaModule } from './motor-recibos-caja.module.js';
export {
  CANDADO_RECIBOS,
  type LineaReciboMotor,
  MotorRecibosCajaService,
  type ReciboLibreMotor,
} from './motor-recibos-caja.service.js';
// Registrar pagos de facturas de cliente con recibo de caja (aplicación web).
export {
  armarConsecutivo,
  type PagoRegistrado,
  PagosFacturasService,
} from './pagos-facturas.service.js';
export {
  type CompraDeProducto,
  type ResumenVentasProducto,
} from './ventas-productos.repositorio.js';
export { type VentanaVentas, VentasProductosService } from './ventas-productos.service.js';
// Pestañas Movimientos contables y Costos y utilidad de la factura (aplicación web).
export type { CostoFactura, MovimientoContable } from './factura-contable-web.repositorio.js';
export {
  type CostosUtilidadFactura,
  FacturaContableWebService,
  type MovimientosFactura,
} from './factura-contable-web.service.js';
// Resoluciones de facturación (custom/integros/admin/setupFacturacion.php).
export { type GrupoResoluciones, ResolucionesWebService } from './resoluciones-web.service.js';
// Edición de costos de factura y sus tipos (custom/integros/class/api_costosfactura.class.php).
export type { TipoCosto } from './costos-factura-web.repositorio.js';
export {
  type CalculoHoras,
  type CatalogosCostos,
  CostosFacturaWebService,
} from './costos-factura-web.service.js';
// Campos extra de Dolibarr (llx_extrafields) en listados: los usa también compras.
export {
  type ColumnaExtra,
  columnasExtra,
  constantesUsadas,
  type DefinicionExtrafield,
} from './campos-extra.js';
export { traduccionDolibarr } from './traducciones-dolibarr.js';
export type {
  LineaAsientoRecibo,
  ReciboDetalle,
  ReciboFila,
  ResumenRecibos,
} from './recibos-caja.repositorio.js';
export { RecibosCajaService } from './recibos-caja.service.js';
export type {
  EstadoPresupuesto,
  LineaPresupuesto,
  PresupuestoDetalle,
  PresupuestoFila,
  ResumenPresupuestos,
} from './presupuestos.repositorio.js';
export { PresupuestosService } from './presupuestos.service.js';
export {
  type AccionesPresupuesto,
  pesosMinimo,
  precioLineaNueva,
  PresupuestosEdicionService,
  type ResultadoPresupuesto,
  revisarPrecioMinimo,
  valoresLinea,
} from './presupuestos-edicion.service.js';
export { PresupuestosDocumentoService } from './presupuestos-documento.service.js';
export {
  FacturaDesdePresupuestoService,
  type FormularioFacturaPresupuesto,
} from './factura-desde-presupuesto.service.js';
export {
  FacturaDesdePedidoService,
  type FormularioFacturaPedido,
} from './factura-desde-pedido.service.js';
export {
  detalleRespuestaDian,
  TIPOS_ENVIO_DIAN,
  type DetalleRespuestaDian,
} from './respuesta-dian-detalle.js';
