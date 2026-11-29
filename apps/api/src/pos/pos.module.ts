import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { PosDominioModule } from '@erp/domain/pos';
import { CajaController } from './caja.controller.js';
import { PosController } from './pos.controller.js';

@Module({
  imports: [AuthModule, PosDominioModule],
  controllers: [PosController, CajaController],
})
export class PosModule {}
