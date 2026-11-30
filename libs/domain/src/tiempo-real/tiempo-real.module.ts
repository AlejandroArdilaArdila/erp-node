import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { AutenticacionWssService } from './autenticacion-wss.service.js';
import { CanalTiempoReal } from './canal-tiempo-real.js';
import { TiempoRealRepositorio } from './tiempo-real.repositorio.js';
import { TiempoRealService } from './tiempo-real.service.js';

/**
 * Dominio tiempo real: el servidor Socket.IO del POS y de Dolibarr (antes
 * apipos/wss): usuarios conectados, envío de eventos, eventos pendientes y
 * errores de sincronización del servidor local.
 */
@Module({
  imports: [AuthModule, ConfiguracionModule],
  providers: [AutenticacionWssService, CanalTiempoReal, TiempoRealRepositorio, TiempoRealService],
  exports: [AutenticacionWssService, CanalTiempoReal, TiempoRealService],
})
export class TiempoRealModule {}
