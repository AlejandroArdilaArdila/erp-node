import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { PedidosRepositorio } from './pedidos.repositorio.js';
import { PedidosService } from './pedidos.service.js';

/** Dominio pedidos: órdenes de venta (llx_commande) y preórdenes (integrospresta). */
@Module({
  imports: [ConfiguracionModule, ProductosModule, TercerosModule],
  providers: [PedidosRepositorio, PedidosService],
  exports: [PedidosService],
})
export class PedidosModule {}
