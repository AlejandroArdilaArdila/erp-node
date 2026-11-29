import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { BoldCliente } from './bold.cliente.js';
import { BoldRepositorio } from './bold.repositorio.js';
import { BoldService } from './bold.service.js';

/** Dominio pagos: cobros con pasarelas (Bold: QR Bre-B, link de pagos y datáfono). */
@Module({
  imports: [AuthModule],
  providers: [BoldRepositorio, BoldCliente, BoldService],
  exports: [BoldService],
})
export class PagosModule {}
