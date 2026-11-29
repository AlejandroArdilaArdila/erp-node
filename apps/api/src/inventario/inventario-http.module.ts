import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { InventarioModule } from '@erp/domain/inventario';
import { TomaFisicaController } from './toma-fisica.controller.js';

@Module({
  imports: [AuthModule, InventarioModule],
  controllers: [TomaFisicaController],
})
export class InventarioHttpModule {}
