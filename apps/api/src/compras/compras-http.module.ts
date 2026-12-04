import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ComprasModule } from '@erp/domain/compras';
import { FacturasProveedorWebController } from './facturas-proveedor-web.controller.js';

@Module({
  imports: [AuthModule, ComprasModule],
  controllers: [FacturasProveedorWebController],
})
export class ComprasHttpModule {}
