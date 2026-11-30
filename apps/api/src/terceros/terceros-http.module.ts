import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { ClientesController } from './clientes.controller.js';
import { TercerosController } from './terceros.controller.js';
import { TercerosWebController } from './terceros-web.controller.js';

@Module({
  imports: [AuthModule, TercerosModule, ProductosModule],
  controllers: [TercerosController, ClientesController, TercerosWebController],
})
export class TercerosHttpModule {}
