import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { CorreoModule } from '@erp/domain/correo';
import { CorreoWebController } from './correo-web.controller.js';

@Module({
  imports: [AuthModule, CorreoModule],
  controllers: [CorreoWebController],
})
export class CorreoHttpModule {}
