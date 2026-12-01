import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { AutenticacionWssService } from './autenticacion-wss.service.js';
import { AvisosPosService } from './avisos-pos.service.js';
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
  providers: [
    AutenticacionWssService,
    AvisosPosService,
    CanalTiempoReal,
    TiempoRealRepositorio,
    TiempoRealService,
  ],
  exports: [AutenticacionWssService, AvisosPosService, CanalTiempoReal, TiempoRealService],
})
export class TiempoRealModule {}
