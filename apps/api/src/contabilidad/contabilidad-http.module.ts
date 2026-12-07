import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { BloqueosPeriodosWebController } from './bloqueos-periodos-web.controller.js';
import { InformacionTributariaWebController } from './informacion-tributaria-web.controller.js';
import { PlantillasContablesWebController } from './plantillas-contables-web.controller.js';
import { CierreFiscalWebController } from './cierre-fiscal-web.controller.js';
import { ActivosFijosWebController } from './activos-fijos-web.controller.js';
import {
  InmueblesWebController,
  PolizasWebController,
  VehiculosWebController,
} from './activos-registros-web.controller.js';
import { DepreciacionesWebController } from './depreciaciones-web.controller.js';
import { RetencionesConsolidacionWebController } from './retenciones-consolidacion-web.controller.js';
import { RetencionesGestionWebController } from './retenciones-gestion-web.controller.js';
import { RetencionesTarjetasWebController } from './retenciones-tarjetas-web.controller.js';
import { RetencionesRecibidasWebController } from './retenciones-recibidas-web.controller.js';
import { NotasContablesWebController } from './notas-contables-web.controller.js';
import { PucWebController } from './puc-web.controller.js';
import { RegistrosContablesWebController } from './registros-contables-web.controller.js';

@Module({
  imports: [AuthModule, ContabilidadModule],
  controllers: [
    BloqueosPeriodosWebController,
    RegistrosContablesWebController,
    InformacionTributariaWebController,
    PucWebController,
    PlantillasContablesWebController,
    NotasContablesWebController,
    CierreFiscalWebController,
    ActivosFijosWebController,
    InmueblesWebController,
    VehiculosWebController,
    PolizasWebController,
    DepreciacionesWebController,
    RetencionesConsolidacionWebController,
    RetencionesGestionWebController,
    RetencionesTarjetasWebController,
    RetencionesRecibidasWebController,
  ],
})
export class ContabilidadHttpModule {}
