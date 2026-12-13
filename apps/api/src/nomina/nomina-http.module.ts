import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { NominaModule } from '@erp/domain/nomina';
import { NominaCesantiasWebController } from './nomina-cesantias-web.controller.js';
import { NominaConceptosWebController } from './nomina-conceptos-web.controller.js';
import { NominaConfiguracionAjustesWebController } from './nomina-configuracion-ajustes-web.controller.js';
import { NominaConfiguracionWebController } from './nomina-configuracion-web.controller.js';
import { NominaDesprendiblesWebController } from './nomina-desprendibles-web.controller.js';
import { NominaExportacionesWebController } from './nomina-exportaciones-web.controller.js';
import { NominaDotacionEntregasWebController } from './nomina-dotacion-entregas-web.controller.js';
import { NominaDotacionWebController } from './nomina-dotacion-web.controller.js';
import { NominaFamiliaWebController } from './nomina-familia-web.controller.js';
import { NominaHorasExtraWebController } from './nomina-horas-extra-web.controller.js';
import { NominaJornadaWebController } from './nomina-jornada-web.controller.js';
import { NominaLibroVacacionesWebController } from './nomina-libro-vacaciones-web.controller.js';
import { NominaLiquidacionContratoWebController } from './nomina-liquidacion-contrato-web.controller.js';
import { NominaLiquidacionDatosWebController } from './nomina-liquidacion-datos-web.controller.js';
import { NominaLiquidacionWebController } from './nomina-liquidacion-web.controller.js';
import { NominaNovedadesWebController } from './nomina-novedades-web.controller.js';
import { NominaElectronicaWebController } from './nomina-electronica-web.controller.js';
import { NominaPagosWebController } from './nomina-pagos-web.controller.js';
import { NominaPerfilWebController } from './nomina-perfil-web.controller.js';
import { NominaPrimasWebController } from './nomina-primas-web.controller.js';
import { NominaProvisionesWebController } from './nomina-provisiones-web.controller.js';
import { NominaTurnosWebController } from './nomina-turnos-web.controller.js';
import { NominaVacacionesWebController } from './nomina-vacaciones-web.controller.js';
import { NominaValoresAnualesWebController } from './nomina-valores-anuales-web.controller.js';
import { NominaApagadaMiddleware } from './nomina-apagada.middleware.js';

const CONTROLADORES = [
  NominaPerfilWebController,
  NominaElectronicaWebController,
  NominaConfiguracionWebController,
  NominaConfiguracionAjustesWebController,
  NominaValoresAnualesWebController,
  NominaJornadaWebController,
  NominaHorasExtraWebController,
  NominaConceptosWebController,
  NominaCesantiasWebController,
  NominaVacacionesWebController,
  NominaLibroVacacionesWebController,
  NominaPrimasWebController,
  NominaLiquidacionContratoWebController,
  NominaProvisionesWebController,
  NominaNovedadesWebController,
  NominaLiquidacionDatosWebController,
  NominaTurnosWebController,
  NominaLiquidacionWebController,
  NominaDesprendiblesWebController,
  NominaExportacionesWebController,
  NominaPagosWebController,
  NominaFamiliaWebController,
  NominaDotacionWebController,
  NominaDotacionEntregasWebController,
];

/** Nómina en la aplicación web (reemplaza custom/nomina de Dolibarr). */
@Module({
  imports: [AuthModule, NominaModule],
  controllers: CONTROLADORES,
})
export class NominaHttpModule implements NestModule {
  /** Con NOMINA_WEB apagada, todas las rutas de nómina responden 404 (antes de la sesión). */
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(NominaApagadaMiddleware).forRoutes(...CONTROLADORES);
  }
}
