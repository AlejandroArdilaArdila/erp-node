import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { TercerosModule } from '@erp/domain/terceros';
import { LimiteSolicitudesGuard } from '@erp/shared';
import { AppMovilController } from './app-movil.controller.js';

@Module({
  imports: [AuthModule, TercerosModule],
  controllers: [AppMovilController],
  providers: [LimiteSolicitudesGuard],
})
export class AppMovilHttpModule {}
