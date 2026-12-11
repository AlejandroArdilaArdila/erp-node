import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { FabricacionModule } from '@erp/domain/fabricacion';
import { ListasMaterialesWebController } from './listas-materiales-web.controller.js';
import { OrdenesFabricacionWebController } from './ordenes-fabricacion-web.controller.js';
import { PuestosTrabajoWebController } from './puestos-trabajo-web.controller.js';

@Module({
  imports: [AuthModule, FabricacionModule],
  controllers: [
    ListasMaterialesWebController,
    OrdenesFabricacionWebController,
    PuestosTrabajoWebController,
  ],
})
export class FabricacionHttpModule {}
