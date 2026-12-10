import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { BodegaModule } from '@erp/domain/bodega';
import { BodegaWebController } from './bodega-web.controller.js';

@Module({
  imports: [AuthModule, BodegaModule],
  controllers: [BodegaWebController],
})
export class BodegaHttpModule {}
