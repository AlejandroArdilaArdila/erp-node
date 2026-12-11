import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { TercerosModule } from '@erp/domain/terceros';
import { AgendaEdicionRepositorio } from './agenda-edicion.repositorio.js';
import { AgendaEdicionService } from './agenda-edicion.service.js';
import { AgendaRepositorio } from './agenda.repositorio.js';
import { AgendaService } from './agenda.service.js';

/** Dominio agenda: los eventos de llx_actioncomm (comm/action de Dolibarr). */
@Module({
  imports: [AuthModule, TercerosModule],
  providers: [AgendaRepositorio, AgendaService, AgendaEdicionRepositorio, AgendaEdicionService],
  exports: [AgendaService, AgendaEdicionService],
})
export class AgendaModule {}
