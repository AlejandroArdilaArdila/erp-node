import { Module } from '@nestjs/common';
import { DocumentosModule } from '@erp/domain/documentos';
import { BancosWebRepositorio } from './bancos-web.repositorio.js';
import { BancosWebService } from './bancos-web.service.js';

/**
 * Dominio bancos: cuentas bancarias y cajas (llx_bank_account) y sus movimientos (llx_bank).
 *
 * Deuda: para mostrar los movimientos lee nombres de terceros, usuarios y pagos (llx_societe,
 * llx_user, llx_paiement…), de otros dominios; solo lectura, como `facturacion`.
 */
@Module({
  imports: [DocumentosModule],
  providers: [BancosWebRepositorio, BancosWebService],
  exports: [BancosWebService],
})
export class BancosModule {}
