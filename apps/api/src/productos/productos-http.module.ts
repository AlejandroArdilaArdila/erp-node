import { PromocionesWebController } from './promociones-web.controller.js';
import { CambiosPrecioWebController } from './cambios-precio-web.controller.js';
import { ProductosWebController } from './productos-web.controller.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ProductosModule } from '@erp/domain/productos';
import { ProductosClienteController } from './productos-cliente.controller.js';
import { ProductosPosController } from './productos-pos.controller.js';
import { ProductosController } from './productos.controller.js';

@Module({
  imports: [AuthModule, ProductosModule],
  controllers: [
    ProductosController,
    ProductosPosController,
    ProductosClienteController,
    ProductosWebController,
    PromocionesWebController,
    CambiosPrecioWebController,
  ],
})
export class ProductosHttpModule {}
