/** API pública del dominio compras. */
export { ComprasModule } from './compras.module.js';
export {
  type ColumnaListadoCompras,
  type FichaFacturaProveedorWeb,
  esDocumentoSoporte,
  FacturasProveedorService,
  type TienePermisoCompras,
} from './facturas-proveedor.service.js';
export {
  type AccionesFacturaProveedor,
  FacturasProveedorEdicionService,
  type LineaPropuestaFactura,
  type PropuestaFacturaOrden,
  type PropuestaFacturaSinOrden,
} from './facturas-proveedor-edicion.service.js';
export { FacturasProveedorLineaService } from './facturas-proveedor-linea.service.js';
export { AnulacionNotaCreditoService } from './anulacion-nota-credito.service.js';
export {
  EnvioDocumentoSoporteService,
  type ResultadoEnvioSoporte,
} from './envio-documento-soporte.service.js';
export { AbandonoFacturaProveedorService } from './abandono-factura-proveedor.service.js';
export { ConfiguracionComprasSugeridasService } from './configuracion-compras-sugeridas.service.js';
export {
  ExcelComprasSugeridasService,
  MAX_PROVEEDORES_EXCEL,
} from './excel-compras-sugeridas.service.js';
export {
  FORMULAS_PEDIDO,
  FormulasComprasSugeridasService,
  type ProveedorFormula,
} from './formulas-compras-sugeridas.service.js';
export {
  type DetalleAnalisis,
  HistorialComprasSugeridasService,
  type ProductoAnalisis,
} from './historial-compras-sugeridas.service.js';
export type { ResumenAnalisis } from './historial-compras-sugeridas.repositorio.js';
export { type EgresoLibreRegistrado, EgresosLibresService } from './egresos-libres.service.js';
// Motor de egresos para otros dominios (Nómina), dentro de su transacción (docs/nomina-pagos.md).
export { MotorEgresosModule } from './motor-egresos.module.js';
export {
  type AuditoriaFacturasEgreso,
  CANDADO_EGRESOS,
  type EgresoLibreMotor,
  type LineaEgresoMotor,
  MotorEgresosService,
  type OpcionesAnulacion,
  type PrevioEgreso,
  type TerceroLineaEgreso,
} from './motor-egresos.service.js';
export type { EgresoAnulado } from './egresos-comun.js';
export type {
  EgresoFila,
  LineaAsientoEgreso,
  ResumenEgresos,
} from './egresos-listado.repositorio.js';
export { type EgresoFicha, EgresosListadoService } from './egresos-listado.service.js';
export { EgresosDocumentoService } from './egresos-documento.service.js';
export { OrdenesCompraCorreoService } from './ordenes-compra-correo.service.js';
export { type EgresoRegistrado, EgresosProveedorService } from './egresos-proveedor.service.js';
export {
  FacturasProveedorValidacionService,
  type ResultadoValidacion,
} from './facturas-proveedor-validacion.service.js';
export type {
  AlcanceFacturasProveedor,
  EstadoFacturaProveedor,
  FilaListadoFacturaProveedor,
  ResumenFacturasProveedor,
  TipoFacturaProveedor,
} from './facturas-proveedor.repositorio.js';
export {
  type ColumnaListadoOrden,
  type FichaOrdenCompraWeb,
  OrdenesCompraService,
} from './ordenes-compra.service.js';
export type {
  EstadoOrdenCompra,
  FilaListadoOrdenCompra,
  ResumenOrdenesCompra,
} from './ordenes-compra.repositorio.js';
export {
  type AccionesOrden,
  OrdenesCompraEdicionService,
  type ResultadoOrden,
} from './ordenes-compra-edicion.service.js';
export {
  type FilaProductoOrden,
  OrdenesCompraLineaService,
  type ProductosOrdenLinea,
} from './ordenes-compra-linea.service.js';
export { OrdenesCompraPdfService } from './ordenes-compra-pdf.service.js';
export { DocumentoSoportePdfService } from './documento-soporte-pdf.service.js';
// Logo de la empresa para los PDF (también lo usa el desprendible de nómina).
export { logoEmpresaPdf } from './logo-empresa-pdf.js';
export {
  type AccionesRecepcionOrden,
  OrdenesCompraRecepcionService,
  type ResultadoRecepcion,
} from './ordenes-compra-recepcion.service.js';
export {
  ComprasSugeridasOrdenesService,
  type ResultadoOrdenSugerida,
} from './compras-sugeridas-ordenes.service.js';
export {
  type AlmacenCompras,
  ComprasSugeridasService,
  type OpcionesComprasSugeridas,
  PERIODOS_COMPRAS,
  type PeriodoComprasSugeridas,
  type ResultadoComprasSugeridas,
} from './compras-sugeridas.service.js';
export type {
  FilaCompraSugerida,
  FuentePrecioCompra,
  RepartoSugerencia,
  Tendencia,
  Urgencia,
} from './compras-sugeridas.repositorio.js';
export {
  ImportacionXmlCompraService,
  type LecturaXmlCompra,
  type LineaXmlPropuesta,
} from './importacion-xml-compra.service.js';
export type { FacturaXmlDian, LineaXmlDian } from './factura-xml-dian.js';
export { HistorialOrdenesSugeridasService } from './historial-ordenes-sugeridas.service.js';
export type { OrdenSugeridaHistorial } from './historial-ordenes-sugeridas.repositorio.js';
