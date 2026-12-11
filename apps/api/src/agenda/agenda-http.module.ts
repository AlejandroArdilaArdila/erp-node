import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { AgendaModule } from '@erp/domain/agenda';
import { AgendaWebController } from './agenda-web.controller.js';

@Module({
  imports: [AuthModule, AgendaModule],
  controllers: [AgendaWebController],
})
export class AgendaHttpModule {}
