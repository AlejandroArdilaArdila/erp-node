import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import {
  CatalogosTercerosWebController,
  ClienteTerceroWebController,
} from './cliente-tercero-web.controller.js';
import { ClientesController } from './clientes.controller.js';
import { ContactosTerceroWebController } from './contactos-tercero-web.controller.js';
import {
  CuentasTerceroWebController,
  ProveedorTerceroWebController,
} from './proveedor-cuentas-web.controller.js';
import { TercerosController } from './terceros.controller.js';
import { TercerosWebController } from './terceros-web.controller.js';

@Module({
  imports: [AuthModule, TercerosModule, ProductosModule],
  controllers: [
    TercerosController,
    ClientesController,
    TercerosWebController,
    ContactosTerceroWebController,
    ClienteTerceroWebController,
    CatalogosTercerosWebController,
    ProveedorTerceroWebController,
    CuentasTerceroWebController,
  ],
})
export class TercerosHttpModule {}
