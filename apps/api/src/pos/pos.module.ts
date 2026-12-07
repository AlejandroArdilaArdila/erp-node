import { AperturasWebController } from './aperturas-web.controller.js';
import { TerminalUsuarioWebController } from './terminal-usuario-web.controller.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { PosDominioModule } from '@erp/domain/pos';
import { ProductosModule } from '@erp/domain/productos';
import { CajaController } from './caja.controller.js';
import { ConfiguracionPosWebController } from './configuracion-pos-web.controller.js';
import { EntradasSalidasController } from './entradas-salidas.controller.js';
import { PosController } from './pos.controller.js';

@Module({
  imports: [AuthModule, PosDominioModule, ProductosModule],
  controllers: [
    PosController,
    CajaController,
    EntradasSalidasController,
    TerminalUsuarioWebController,
    ConfiguracionPosWebController,
    AperturasWebController,
  ],
})
export class PosModule {}
