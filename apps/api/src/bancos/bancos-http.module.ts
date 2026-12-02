import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { BancosModule } from '@erp/domain/bancos';
import { BancosWebController } from './bancos-web.controller.js';

@Module({
  imports: [AuthModule, BancosModule],
  controllers: [BancosWebController],
})
export class BancosHttpModule {}
