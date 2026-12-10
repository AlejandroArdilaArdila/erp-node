import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { MotorRecibosCajaRepositorio } from './motor-recibos-caja.repositorio.js';
import { MotorRecibosCajaService } from './motor-recibos-caja.service.js';

/**
 * Motor de recibos de caja libres (registrar y anular dentro de una transacción ajena), en un
 * módulo pequeño: solo necesita configuración y contabilidad. Así Gastos y viáticos lo usa sin
 * importar FacturacionModule.
 */
@Module({
  imports: [ConfiguracionModule, ContabilidadModule],
  providers: [MotorRecibosCajaRepositorio, MotorRecibosCajaService],
  exports: [MotorRecibosCajaService],
})
export class MotorRecibosCajaModule {}
