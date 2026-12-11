import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { TercerosModule } from '@erp/domain/terceros';
import { AgendaRepositorio } from './agenda.repositorio.js';
import { AgendaService } from './agenda.service.js';

/** Dominio agenda: los eventos de llx_actioncomm (comm/action de Dolibarr). */
@Module({
  imports: [AuthModule, TercerosModule],
  providers: [AgendaRepositorio, AgendaService],
  exports: [AgendaService],
})
export class AgendaModule {}
