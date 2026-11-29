import { Module } from '@nestjs/common';
import { FacturasPosRepositorio } from './facturas-pos.repositorio.js';
import { FacturasPosService } from './facturas-pos.service.js';

/**
 * Dominio facturación: facturas, notas crédito, numeración y resoluciones.
 * Por ahora, consultas de las facturas del POS para el cierre de caja.
 */
@Module({
  providers: [FacturasPosRepositorio, FacturasPosService],
  exports: [FacturasPosService],
})
export class FacturacionModule {}
