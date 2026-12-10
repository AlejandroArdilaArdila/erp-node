import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { FacturacionModule } from '@erp/domain/facturacion';
import { PedidosModule } from '@erp/domain/pedidos';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { PedidosController } from './pedidos.controller.js';
import { PedidosWebController } from './pedidos-web.controller.js';

@Module({
  imports: [AuthModule, FacturacionModule, PedidosModule, ProductosModule, TercerosModule],
  controllers: [PedidosController, PedidosWebController],
})
export class PedidosHttpModule {}
