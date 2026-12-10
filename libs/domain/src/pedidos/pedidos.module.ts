import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { PedidoDesdePresupuestoRepositorio } from './pedido-desde-presupuesto.repositorio.js';
import { PedidoDesdePresupuestoService } from './pedido-desde-presupuesto.service.js';
import { PedidosRepositorio } from './pedidos.repositorio.js';
import { PedidosService } from './pedidos.service.js';
import { PedidosWebRepositorio } from './pedidos-web.repositorio.js';
import { PedidosWebService } from './pedidos-web.service.js';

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
    PedidosWebRepositorio,
    PedidosWebService,
  ],
  exports: [PedidosService, PedidoDesdePresupuestoService, PedidosWebService],
})
export class PedidosModule {}
