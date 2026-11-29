import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ProductosModule } from '@erp/domain/productos';
import { ProductosClienteController } from './productos-cliente.controller.js';
import { ProductosPosController } from './productos-pos.controller.js';
import { ProductosController } from './productos.controller.js';

@Module({
  imports: [AuthModule, ProductosModule],
  controllers: [ProductosController, ProductosPosController, ProductosClienteController],
})
export class ProductosHttpModule {}
