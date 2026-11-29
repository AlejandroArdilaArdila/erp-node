import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { FacturacionModule } from '@erp/domain/facturacion';
import { VentaPosController } from './venta-pos.controller.js';

@Module({
  imports: [AuthModule, FacturacionModule],
  controllers: [VentaPosController],
})
export class FacturacionHttpModule {}
