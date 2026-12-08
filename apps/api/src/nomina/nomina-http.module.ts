import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { NominaModule } from '@erp/domain/nomina';
import { NominaConfiguracionAjustesWebController } from './nomina-configuracion-ajustes-web.controller.js';
import { NominaConfiguracionWebController } from './nomina-configuracion-web.controller.js';
import { NominaPerfilWebController } from './nomina-perfil-web.controller.js';
import { NominaValoresAnualesWebController } from './nomina-valores-anuales-web.controller.js';

/** Nómina en la aplicación web (reemplaza custom/nomina de Dolibarr). */
@Module({
  imports: [AuthModule, NominaModule],
  controllers: [
    NominaPerfilWebController,
    NominaConfiguracionWebController,
    NominaConfiguracionAjustesWebController,
    NominaValoresAnualesWebController,
  ],
})
export class NominaHttpModule {}
