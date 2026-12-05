import { Module } from '@nestjs/common';
import { TiempoRealModule } from '@erp/domain/tiempo-real';
import { ServidorTiempoReal } from './servidor-tiempo-real.js';
import { WssController } from './wss.controller.js';

/** Servidor Socket.IO (/socket.io/) y rutas REST /wss/* del tiempo real. */
@Module({
  imports: [TiempoRealModule],
  controllers: [WssController],
  providers: [ServidorTiempoReal],
})
export class TiempoRealHttpModule {}
