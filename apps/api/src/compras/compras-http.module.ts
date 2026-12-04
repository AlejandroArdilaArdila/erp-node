import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ComprasModule } from '@erp/domain/compras';
import { ComprasSugeridasWebController } from './compras-sugeridas-web.controller.js';
import { FacturasProveedorWebController } from './facturas-proveedor-web.controller.js';
import { OrdenesCompraWebController } from './ordenes-compra-web.controller.js';

@Module({
  imports: [AuthModule, ComprasModule],
  controllers: [
    ComprasSugeridasWebController,
    FacturasProveedorWebController,
    OrdenesCompraWebController,
  ],
})
export class ComprasHttpModule {}
