import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { InventarioModule } from '@erp/domain/inventario';
import { StockWebController } from './stock-web.controller.js';
import { TomaFisicaController } from './toma-fisica.controller.js';

@Module({
  imports: [AuthModule, InventarioModule],
  controllers: [TomaFisicaController, StockWebController],
})
export class InventarioHttpModule {}
