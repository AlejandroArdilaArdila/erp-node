import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ViaticosModule } from '@erp/domain/viaticos';
import { ViaticosWebController } from './viaticos-web.controller.js';

@Module({
  imports: [AuthModule, ViaticosModule],
  controllers: [ViaticosWebController],
})
export class ViaticosHttpModule {}
