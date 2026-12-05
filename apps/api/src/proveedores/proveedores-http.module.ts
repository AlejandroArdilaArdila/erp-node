import { Module } from '@nestjs/common';
import { PedidosModule } from '@erp/domain/pedidos';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { LimiteSolicitudesGuard } from '@erp/shared';
import { PortalProveedoresController } from './portal-proveedores.controller.js';

@Module({
  imports: [PedidosModule, ProductosModule, TercerosModule],
  controllers: [PortalProveedoresController],
  providers: [LimiteSolicitudesGuard],
})
export class ProveedoresHttpModule {}
