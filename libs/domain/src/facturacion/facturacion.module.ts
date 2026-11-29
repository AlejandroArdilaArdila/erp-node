import { Module } from '@nestjs/common';
import { CarteraRepositorio } from './cartera.repositorio.js';
import { CarteraService } from './cartera.service.js';
import { CotizacionesRepositorio } from './cotizaciones.repositorio.js';
import { CotizacionesService } from './cotizaciones.service.js';
import { DetalleFacturaRepositorio } from './detalle-factura.repositorio.js';
import { DetalleFacturaService } from './detalle-factura.service.js';
import { ListadoFacturasRepositorio } from './listado-facturas.repositorio.js';
import { ListadoFacturasService } from './listado-facturas.service.js';
import { NotasCreditoService } from './notas-credito.service.js';
import { DomiciliosRepositorio } from './domicilios.repositorio.js';
import { DomiciliosService } from './domicilios.service.js';
import { TransaccionesDatafonoRepositorio } from './transacciones-datafono.repositorio.js';
import { TransaccionesDatafonoService } from './transacciones-datafono.service.js';
import { FacturasPosRepositorio } from './facturas-pos.repositorio.js';
import { FacturasPosService } from './facturas-pos.service.js';
import { VentaPosRepositorio } from './venta-pos.repositorio.js';
import { VentaPosService } from './venta-pos.service.js';

/**
 * Dominio facturación: facturas, notas crédito, numeración y resoluciones.
 * Por ahora, la venta POS (vía el procedimiento de Dolibarr) y las consultas
 * de facturas del POS para el cierre de caja.
 */
@Module({
  providers: [
    FacturasPosRepositorio,
    FacturasPosService,
    VentaPosRepositorio,
    VentaPosService,
    CarteraRepositorio,
    CarteraService,
    CotizacionesRepositorio,
    CotizacionesService,
    DomiciliosRepositorio,
    DomiciliosService,
    TransaccionesDatafonoRepositorio,
    TransaccionesDatafonoService,
    DetalleFacturaRepositorio,
    DetalleFacturaService,
    NotasCreditoService,
    ListadoFacturasRepositorio,
    ListadoFacturasService,
  ],
  exports: [
    FacturasPosService,
    VentaPosService,
    CarteraService,
    CotizacionesService,
    DomiciliosService,
    TransaccionesDatafonoService,
    DetalleFacturaService,
    NotasCreditoService,
    ListadoFacturasService,
  ],
})
export class FacturacionModule {}
