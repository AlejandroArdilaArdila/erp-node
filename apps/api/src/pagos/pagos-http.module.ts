import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { PagosModule } from '@erp/domain/pagos';
import { BoldController } from './bold.controller.js';

@Module({
  imports: [AuthModule, PagosModule],
  controllers: [BoldController],
})
export class PagosHttpModule {}
