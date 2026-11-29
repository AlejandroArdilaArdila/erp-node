import { Module } from '@nestjs/common';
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
  providers: [FacturasPosRepositorio, FacturasPosService, VentaPosRepositorio, VentaPosService],
  exports: [FacturasPosService, VentaPosService],
})
export class FacturacionModule {}
