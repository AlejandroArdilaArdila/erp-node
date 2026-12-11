import { VentasProductosRepositorio } from './ventas-productos.repositorio.js';
import { VentasProductosService } from './ventas-productos.service.js';
import { PagosFacturasRepositorio } from './pagos-facturas.repositorio.js';
import { PagosFacturasService } from './pagos-facturas.service.js';
import { PresupuestosRepositorio } from './presupuestos.repositorio.js';
import { PresupuestosService } from './presupuestos.service.js';
import { PresupuestosEdicionRepositorio } from './presupuestos-edicion.repositorio.js';
import { PresupuestosEdicionService } from './presupuestos-edicion.service.js';
import { PresupuestosDocumentoRepositorio } from './presupuestos-documento.repositorio.js';
import { PresupuestosDocumentoService } from './presupuestos-documento.service.js';
import { FacturaDesdePresupuestoRepositorio } from './factura-desde-presupuesto.repositorio.js';
import { FacturaDesdePedidoService } from './factura-desde-pedido.service.js';
import { FacturaDesdePresupuestoService } from './factura-desde-presupuesto.service.js';
import { RecibosCajaRepositorio } from './recibos-caja.repositorio.js';
import { RecibosCajaService } from './recibos-caja.service.js';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { DocumentosModule } from '@erp/domain/documentos';
import { FacturaContableWebRepositorio } from './factura-contable-web.repositorio.js';
import { CostosFacturaWebRepositorio } from './costos-factura-web.repositorio.js';
import { CostosFacturaWebService } from './costos-factura-web.service.js';
import { ResolucionesWebRepositorio } from './resoluciones-web.repositorio.js';
import { ResolucionesWebService } from './resoluciones-web.service.js';
import { FacturaContableWebService } from './factura-contable-web.service.js';
import { FacturasWebRepositorio } from './facturas-web.repositorio.js';
import { FacturasWebService } from './facturas-web.service.js';
import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { CorreoModule } from '@erp/domain/correo';
import { FacturasCorreoService } from './facturas-correo.service.js';
import { RecibosCajaDocumentoService } from './recibos-caja-documento.service.js';
import { DocumentoDianRepositorio } from './documento-dian.repositorio.js';
import { DocumentoDianService } from './documento-dian.service.js';
import { EnvioFacturaService } from './envio-factura.service.js';
import { EnvioDianRepositorio } from './envio-dian.repositorio.js';
import { EnvioDianService } from './envio-dian.service.js';
import { FacturadorDianCliente } from './facturador-dian.cliente.js';
import { ColaDianRepositorio } from './cola-dian.repositorio.js';
import { ColaDianService } from './cola-dian.service.js';
import { CarteraRepositorio } from './cartera.repositorio.js';
import { DocumentosClienteRepositorio } from './documentos-cliente.repositorio.js';
import { ResumenClienteService } from './resumen-cliente.service.js';
import { DocumentosProveedorRepositorio } from './documentos-proveedor.repositorio.js';
import { ResumenProveedorService } from './resumen-proveedor.service.js';
import { CarteraService } from './cartera.service.js';
import { CotizacionesRepositorio } from './cotizaciones.repositorio.js';
import { CotizacionesService } from './cotizaciones.service.js';
import { DetalleFacturaRepositorio } from './detalle-factura.repositorio.js';
import { DetalleFacturaService } from './detalle-factura.service.js';
import { ListadoFacturasRepositorio } from './listado-facturas.repositorio.js';
import { ListadoFacturasService } from './listado-facturas.service.js';
import { TransaccionesDianRepositorio } from './transacciones-dian.repositorio.js';
import { TransaccionesDianService } from './transacciones-dian.service.js';
import { NotasCreditoService } from './notas-credito.service.js';
import { NotasCreditoWebService } from './notas-credito-web.service.js';
import { DomiciliosRepositorio } from './domicilios.repositorio.js';
import { DomiciliosService } from './domicilios.service.js';
import { TransaccionesDatafonoRepositorio } from './transacciones-datafono.repositorio.js';
import { TransaccionesDatafonoService } from './transacciones-datafono.service.js';
import { FacturasPosRepositorio } from './facturas-pos.repositorio.js';
import { FacturasPosService } from './facturas-pos.service.js';
import { ColaFacturasService } from './cola-facturas.service.js';
import { VentaPosNativa } from './venta-pos-nativa.js';
import { VentaPosRepositorio } from './venta-pos.repositorio.js';
import { VentaPosService } from './venta-pos.service.js';

/**
 * Dominio facturación: facturas, notas crédito, numeración y resoluciones.
 * Por ahora, la venta POS (vía el procedimiento de Dolibarr) y las consultas
 * de facturas del POS para el cierre de caja.
 */
@Module({
  imports: [ConfiguracionModule, ContabilidadModule, CorreoModule, DocumentosModule],
  providers: [
    FacturasPosRepositorio,
    FacturasPosService,
    VentaPosRepositorio,
    VentaPosNativa,
    ColaFacturasService,
    VentaPosService,
    CarteraRepositorio,
    CarteraService,
    DocumentosClienteRepositorio,
    ResumenClienteService,
    DocumentosProveedorRepositorio,
    ResumenProveedorService,
    CotizacionesRepositorio,
    CotizacionesService,
    DomiciliosRepositorio,
    DomiciliosService,
    TransaccionesDatafonoRepositorio,
    TransaccionesDatafonoService,
    DetalleFacturaRepositorio,
    DetalleFacturaService,
    NotasCreditoService,
    NotasCreditoWebService,
    ListadoFacturasRepositorio,
    ListadoFacturasService,
    TransaccionesDianRepositorio,
    TransaccionesDianService,
    DocumentoDianRepositorio,
    DocumentoDianService,
    FacturasWebRepositorio,
    FacturasWebService,
    FacturasCorreoService,
    RecibosCajaDocumentoService,
    FacturaContableWebService,
    FacturaContableWebRepositorio,
    FacturaContableWebService,
    ResolucionesWebRepositorio,
    ResolucionesWebService,
    CostosFacturaWebRepositorio,
    CostosFacturaWebService,
    PagosFacturasRepositorio,
    PagosFacturasService,
    RecibosCajaRepositorio,
    RecibosCajaService,
    PresupuestosRepositorio,
    PresupuestosService,
    PresupuestosEdicionRepositorio,
    PresupuestosEdicionService,
    PresupuestosDocumentoRepositorio,
    PresupuestosDocumentoService,
    FacturaDesdePresupuestoRepositorio,
    FacturaDesdePresupuestoService,
    FacturaDesdePedidoService,
    VentasProductosRepositorio,
    VentasProductosService,
    EnvioFacturaService,
    EnvioDianRepositorio,
    FacturadorDianCliente,
    EnvioDianService,
    ColaDianRepositorio,
    ColaDianService,
  ],
  exports: [
    FacturasWebService,
    FacturasCorreoService,
    RecibosCajaDocumentoService,
    FacturaContableWebService,
    ResolucionesWebService,
    CostosFacturaWebService,
    PagosFacturasService,
    RecibosCajaService,
    PresupuestosService,
    PresupuestosEdicionService,
    PresupuestosDocumentoService,
    FacturaDesdePresupuestoService,
    FacturaDesdePedidoService,
    VentasProductosService,
    ResumenClienteService,
    ResumenProveedorService,
    FacturasPosService,
    VentaPosService,
    CarteraService,
    CotizacionesService,
    DomiciliosService,
    TransaccionesDatafonoService,
    DetalleFacturaService,
    NotasCreditoService,
    NotasCreditoWebService,
    ListadoFacturasService,
    TransaccionesDianService,
    ColaDianService,
    DocumentoDianService,
    EnvioFacturaService,
    EnvioDianService,
  ],
})
export class FacturacionModule {}
