import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { DocumentosModule } from '@erp/domain/documentos';
import { BancosEdicionRepositorio } from './bancos-edicion.repositorio.js';
import { BancosEdicionService } from './bancos-edicion.service.js';
import { BancosWebRepositorio } from './bancos-web.repositorio.js';
import { BancosWebService } from './bancos-web.service.js';

/**
 * Dominio bancos: cuentas bancarias y cajas (llx_bank_account) y sus movimientos (llx_bank).
 *
 * Deuda: para mostrar los movimientos lee nombres de terceros, usuarios y pagos (llx_societe,
 * llx_user, llx_paiement…), de otros dominios; solo lectura, como `facturacion`.
 */
@Module({
  imports: [ConfiguracionModule, DocumentosModule],
  providers: [
    BancosWebRepositorio,
    BancosWebService,
    BancosEdicionRepositorio,
    BancosEdicionService,
  ],
  exports: [BancosWebService, BancosEdicionService],
})
export class BancosModule {}
