import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ConsultasDinamicasRepositorio } from './consultas-dinamicas.repositorio.js';
import { ConsultasDinamicasService } from './consultas-dinamicas.service.js';
import { GeneradorInformesRepositorio } from './generador/generador-informes.repositorio.js';
import { CorreoInformeService } from './generador/correo-informe.service.js';
import { ReporteIaRepositorio } from './generador/reporte-ia/reporte-ia.repositorio.js';
import { ReporteIaService } from './generador/reporte-ia/reporte-ia.service.js';
import { FormatoPdfInformesService } from './generador/formato-pdf/formato-pdf.service.js';
import { GeneradorInformesService } from './generador/generador-informes.service.js';
import { ConsultaIaRepositorio } from './generador/consulta-ia.repositorio.js';
import { ClienteModeloIa, ConsultaIaService } from './generador/consulta-ia.service.js';
import { DiccionarioDatosRepositorio } from './generador/diccionario-datos.repositorio.js';
import { DiccionarioDatosService } from './generador/diccionario-datos.service.js';
import { MenusInformesRepositorio } from './generador/menus-informes.repositorio.js';
import { MenusInformesService } from './generador/menus-informes.service.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { TiempoRealModule } from '@erp/domain/tiempo-real';
import { DashboardsRepositorio } from './dashboards.repositorio.js';
import { DashboardsService } from './dashboards.service.js';
import { NotificacionesRepositorio } from './notificaciones.repositorio.js';
import { NotificacionesService } from './notificaciones.service.js';
import { TableroRepositorio } from './tablero/tablero.repositorio.js';
import { TableroService } from './tablero/tablero.service.js';
import { ResumenVentasRepositorio } from './ventas/resumen-ventas.repositorio.js';
import { ResumenVentasService } from './ventas/resumen-ventas.service.js';
import { VentasProductosRepositorio } from './ventas/ventas-productos.repositorio.js';
import { VentasProductosService } from './ventas/ventas-productos.service.js';
import { VentasClienteRepositorio } from './ventas/ventas-cliente.repositorio.js';
import { VentasClienteService } from './ventas/ventas-cliente.service.js';
import { VentasProductosMesRepositorio } from './ventas/ventas-productos-mes.repositorio.js';
import { VentasProductosMesService } from './ventas/ventas-productos-mes.service.js';
import { ComparativoVentasRepositorio } from './ventas/comparativo-ventas.repositorio.js';
import { ComparativoVentasService } from './ventas/comparativo-ventas.service.js';
import { VentasMensualesClienteRepositorio } from './ventas/ventas-mensuales-cliente.repositorio.js';
import { VentasMensualesClienteService } from './ventas/ventas-mensuales-cliente.service.js';
import { AjustesSalidaRepositorio } from './inventario/ajustes-salida.repositorio.js';
import { InformesInventarioService } from './inventario/informes-inventario.service.js';
import { InventarioRepositorio } from './inventario/inventario.repositorio.js';
import { MercanciaAgotadaRepositorio } from './inventario/mercancia-agotada.repositorio.js';
import { ReabastecimientoRepositorio } from './inventario/reabastecimiento.repositorio.js';
import { ConfigInformesRepositorio } from './costos/config-informes.repositorio.js';
import { ConfigInformesService } from './costos/config-informes.service.js';
import { IngresosClienteRepositorio } from './rentabilidad/ingresos-cliente.repositorio.js';
import { InformesRentabilidadService } from './rentabilidad/informes-rentabilidad.service.js';
import { MargenProductoRepositorio } from './rentabilidad/margen-producto.repositorio.js';
import { SelectoresRentabilidadRepositorio } from './rentabilidad/selectores-rentabilidad.repositorio.js';
import { UtilidadFacturaRepositorio } from './rentabilidad/utilidad-factura.repositorio.js';
import { ComparativoComprasRepositorio } from './compras/comparativo-compras.repositorio.js';
import { ComprasMensualesRepositorio } from './compras/compras-mensuales.repositorio.js';
import { ComprasProveedorRepositorio } from './compras/compras-proveedor.repositorio.js';
import { ConfigComprasRepositorio } from './compras/config-compras.repositorio.js';
import { InformesComprasService } from './compras/informes-compras.service.js';
import { ResumenComprasRepositorio } from './compras/resumen-compras.repositorio.js';
import { EdadesRepositorio } from './edades/edades.repositorio.js';
import { EdadesService } from './edades/edades.service.js';
import { OpcionesInformesRepositorio } from './opciones-informes.repositorio.js';
import { OpcionesInformesService } from './opciones-informes.service.js';
import { PdfInformesService } from './pdf/pdf-informes.service.js';

/**
 * Dominio informes: dashboards dinámicos, consultas, el tablero de inicio de la aplicación web y
 * la bandeja de notificaciones (la campana).
 */
@Module({
  imports: [AuthModule, ConfiguracionModule, TiempoRealModule],
  providers: [
    DashboardsRepositorio,
    DashboardsService,
    ConsultasDinamicasRepositorio,
    ConsultasDinamicasService,
    GeneradorInformesRepositorio,
    GeneradorInformesService,
    FormatoPdfInformesService,
    CorreoInformeService,
    ReporteIaService,
    ReporteIaRepositorio,
    DiccionarioDatosRepositorio,
    DiccionarioDatosService,
    MenusInformesRepositorio,
    MenusInformesService,
    ConsultaIaRepositorio,
    ClienteModeloIa,
    ConsultaIaService,
    TableroRepositorio,
    TableroService,
    NotificacionesRepositorio,
    NotificacionesService,
    ResumenVentasRepositorio,
    ResumenVentasService,
    ConfigInformesRepositorio,
    ConfigInformesService,
    VentasProductosRepositorio,
    VentasProductosService,
    VentasClienteRepositorio,
    VentasClienteService,
    VentasProductosMesRepositorio,
    VentasProductosMesService,
    ComparativoVentasRepositorio,
    ComparativoVentasService,
    VentasMensualesClienteRepositorio,
    VentasMensualesClienteService,
    MercanciaAgotadaRepositorio,
    ReabastecimientoRepositorio,
    AjustesSalidaRepositorio,
    InventarioRepositorio,
    InformesInventarioService,
    ResumenComprasRepositorio,
    ComprasProveedorRepositorio,
    ComprasMensualesRepositorio,
    ComparativoComprasRepositorio,
    ConfigComprasRepositorio,
    InformesComprasService,
    EdadesRepositorio,
    UtilidadFacturaRepositorio,
    MargenProductoRepositorio,
    IngresosClienteRepositorio,
    SelectoresRentabilidadRepositorio,
    InformesRentabilidadService,
    EdadesService,
    OpcionesInformesRepositorio,
    OpcionesInformesService,
    PdfInformesService,
  ],
  exports: [
    DashboardsService,
    ConsultasDinamicasService,
    GeneradorInformesService,
    FormatoPdfInformesService,
    CorreoInformeService,
    ReporteIaService,
    DiccionarioDatosService,
    MenusInformesService,
    ConsultaIaService,
    TableroService,
    NotificacionesService,
    ResumenVentasService,
    VentasProductosService,
    VentasClienteService,
    VentasProductosMesService,
    ComparativoVentasService,
    VentasMensualesClienteService,
    InformesInventarioService,
    InformesComprasService,
    InformesRentabilidadService,
    EdadesService,
    OpcionesInformesService,
    PdfInformesService,
  ],
})
export class InformesModule {}
