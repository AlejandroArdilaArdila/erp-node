import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { FabricacionModule } from '@erp/domain/fabricacion';
import { ListasMaterialesWebController } from './listas-materiales-web.controller.js';

@Module({
  imports: [AuthModule, FabricacionModule],
  controllers: [ListasMaterialesWebController],
})
export class FabricacionHttpModule {}
