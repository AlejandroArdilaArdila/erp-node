import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { FacturacionModule } from '@erp/domain/facturacion';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { CotizacionesController } from './cotizaciones.controller.js';
import { PedidosPosController } from './pedidos-pos.controller.js';
import { VentaPosController } from './venta-pos.controller.js';

@Module({
  imports: [AuthModule, FacturacionModule, TercerosModule, ProductosModule],
  controllers: [VentaPosController, CotizacionesController, PedidosPosController],
})
export class FacturacionHttpModule {}
