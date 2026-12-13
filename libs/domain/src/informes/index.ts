/** API pública del dominio informes. */
export {
  type DashboardDetalleLegado,
  type DashboardListadoLegado,
  DashboardsService,
  idDeRuta,
} from './dashboards.service.js';
export { InformesModule } from './informes.module.js';
export { ConsultasDinamicasService } from './consultas-dinamicas.service.js';
export {
  type ColumnaGenerador,
  type ConsultaDetalle,
  type ConsultaListada,
  GeneradorInformesService,
  MAX_FILAS_GENERADOR,
  type PlantillaListada,
  type DatosEmpresaInforme,
  type ResultadoGenerador,
} from './generador/generador-informes.service.js';
export { DiccionarioDatosService } from './generador/diccionario-datos.service.js';
export { MenusInformesService } from './generador/menus-informes.service.js';
export { ConsultaIaService } from './generador/consulta-ia.service.js';
export type { SugerenciaDiccionario } from './generador/sugerir-diccionario.js';
export type { RelacionBase, TablaBase } from './generador/generador-informes.repositorio.js';
export {
  CLAVES_WIDGET,
  type ClaveWidget,
  NO_MIGRADOS,
  TableroService,
  type WidgetCatalogo,
  WIDGETS,
} from './tablero/tablero.service.js';
export { PERIODOS, type Periodo } from './tablero/periodos.js';
export { COLORES_TABLERO, type ColorTablero } from './tablero/preferencias.js';
export { type Aviso, NotificacionesService } from './notificaciones.service.js';
export type { ExplicacionMargen, ResumenMargen } from './ventas/explicar-margen.js';
export type { LineaExplicacion } from './ventas/explicar-margen.repositorio.js';
export { ResumenVentasService } from './ventas/resumen-ventas.service.js';
export type { ResumenVentasFila } from './ventas/resumen-ventas.repositorio.js';
export {
  type ConfigCostoVentasProductos,
  VentasProductosService,
} from './ventas/ventas-productos.service.js';
export type {
  TotalesVentasProductos,
  VentaProductoFila,
} from './ventas/ventas-productos.repositorio.js';
export { VentasClienteService } from './ventas/ventas-cliente.service.js';
export type {
  FacturaDeFilaCliente,
  TotalesVentasCliente,
  VentaClienteFila,
} from './ventas/ventas-cliente.repositorio.js';
export {
  type ConfigCostoVentasProductosMes,
  VentasProductosMesService,
} from './ventas/ventas-productos-mes.service.js';
export type {
  DiaVentaProductoMes,
  TotalesVentasProductosMes,
  VentaProductoMesFila,
} from './ventas/ventas-productos-mes.repositorio.js';
export {
  ComparativoVentasService,
  type ResultadoComparativoVentas,
} from './ventas/comparativo-ventas.service.js';
export type {
  ComparativoVentasFila,
  TotalesComparativoVentas,
} from './ventas/comparativo-ventas.repositorio.js';
export { VentasMensualesClienteService } from './ventas/ventas-mensuales-cliente.service.js';
export type {
  TotalesVentasMensualesCliente,
  VentaMensualClienteFila,
} from './ventas/ventas-mensuales-cliente.repositorio.js';
export type { CategoriaInforme } from './ventas/ventas-mensuales-cliente.filtros.js';
export {
  type ConfigCostoInventario,
  InformesInventarioService,
} from './inventario/informes-inventario.service.js';
export type { InventarioFila, TotalesInventario } from './inventario/inventario.repositorio.js';
export type { MercanciaAgotadaFila } from './inventario/mercancia-agotada.repositorio.js';
export type { ReabastecimientoFila } from './inventario/reabastecimiento.repositorio.js';
export type {
  AjusteSalidaFila,
  TotalesAjustesSalida,
} from './inventario/ajustes-salida.repositorio.js';
export {
  type ConfigMargenRentabilidad,
  InformesRentabilidadService,
} from './rentabilidad/informes-rentabilidad.service.js';
export type { FormaMargen } from './rentabilidad/margen-sql.js';
export type { OpcionSelector } from './rentabilidad/selectores-rentabilidad.repositorio.js';
export type { TotalesUtilidad, UtilidadFila } from './rentabilidad/utilidad-factura.repositorio.js';
export type { MargenProductoFila } from './rentabilidad/margen-producto.repositorio.js';
export type {
  IngresoClienteFila,
  TotalesIngresos,
} from './rentabilidad/ingresos-cliente.repositorio.js';
export {
  type ConfigMargenComprasProveedor,
  InformesComprasService,
} from './compras/informes-compras.service.js';
export type {
  ResumenComprasFila,
  TotalesResumenCompras,
} from './compras/resumen-compras.repositorio.js';
export type {
  CompraProveedorFila,
  TotalesComprasProveedor,
} from './compras/compras-proveedor.repositorio.js';
export type {
  CompraMensualFila,
  TotalesComprasMensuales,
} from './compras/compras-mensuales.repositorio.js';
export type {
  ComparativoComprasFila,
  TotalesComparativoCompras,
} from './compras/comparativo-compras.repositorio.js';
export {
  type FichaTerceroEdades,
  EdadesService,
  type SemanaProyeccion,
} from './edades/edades.service.js';
export type { TipoEdades } from './edades/edades-sql.js';
export type {
  DatosTercero,
  EdadDocumentoFila,
  EdadPorTerceroFila,
  EdadProyeccionFila,
  MesTercero,
  PagoTerceroFila,
  TotalesEdades,
  TotalesPorTercero,
  TotalesProyeccion,
} from './edades/edades.repositorio.js';
export { type OpcionesInformes, OpcionesInformesService } from './opciones-informes.service.js';
export { MAX_FILAS_PDF, PdfInformesService } from './pdf/pdf-informes.service.js';
export {
  type FondoFormato,
  FormatoPdfInformesService,
  MAX_BYTES_IMAGEN_FORMATO,
  MAX_FILAS_FORMATO_PDF,
} from './generador/formato-pdf/formato-pdf.service.js';
export {
  CorreoInformeService,
  MAX_CC_CORREO,
  MAX_DESTINATARIOS_CORREO,
} from './generador/correo-informe.service.js';
export {
  MAX_FILAS_REPORTE_IA,
  ReporteIaService,
} from './generador/reporte-ia/reporte-ia.service.js';
// PDF de tabla con el encabezado de la empresa (también lo usan otros dominios: nómina).
export {
  type EncabezadoEmpresaPdf,
  tablaInformePdf,
  type TablaInformePdf,
} from './pdf/tabla-informe-pdf.js';
