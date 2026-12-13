import { LimiteSolicitudesGuard } from '@erp/shared';
import { ConsultasDinamicasController } from './consultas-dinamicas.controller.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { InformesModule } from '@erp/domain/informes';
import { DashboardsController } from './dashboards.controller.js';
import { GeneradorInformesWebController } from './generador-informes-web.controller.js';
import { InformesComprasWebController } from './informes-compras-web.controller.js';
import { InformesEdadesWebController } from './informes-edades-web.controller.js';
import { InformesOpcionesWebController } from './informes-opciones-web.controller.js';
import { InformesInventarioWebController } from './informes-inventario-web.controller.js';
import { InformesRentabilidadWebController } from './informes-rentabilidad-web.controller.js';
import { InformesVentasWebController } from './informes-ventas-web.controller.js';
import { InformesVentasComparativosWebController } from './informes-ventas-comparativos-web.controller.js';
import { TableroWebController } from './tablero-web.controller.js';

@Module({
  imports: [AuthModule, InformesModule],
  controllers: [
    DashboardsController,
    ConsultasDinamicasController,
    TableroWebController,
    InformesVentasWebController,
    InformesVentasComparativosWebController,
    InformesInventarioWebController,
    InformesEdadesWebController,
    InformesComprasWebController,
    InformesRentabilidadWebController,
    InformesOpcionesWebController,
    GeneradorInformesWebController,
  ],
  providers: [LimiteSolicitudesGuard],
})
export class InformesHttpModule {}
