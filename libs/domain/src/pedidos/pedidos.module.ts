import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { PedidoDesdePresupuestoRepositorio } from './pedido-desde-presupuesto.repositorio.js';
import { PedidoDesdePresupuestoService } from './pedido-desde-presupuesto.service.js';
import { PedidosRepositorio } from './pedidos.repositorio.js';
import { PedidosService } from './pedidos.service.js';

/**
 * Dominio pedidos: órdenes de venta (llx_commande), preórdenes (integrospresta) y pedidos creados
 * desde un presupuesto firmado.
 */
@Module({
  imports: [ConfiguracionModule, ProductosModule, TercerosModule],
  providers: [
    PedidosRepositorio,
    PedidosService,
    PedidoDesdePresupuestoRepositorio,
    PedidoDesdePresupuestoService,
  ],
  exports: [PedidosService, PedidoDesdePresupuestoService],
})
export class PedidosModule {}
