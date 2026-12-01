import { LimiteSolicitudesGuard } from '@erp/shared';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { AuthController } from './auth.controller.js';
import { SesionPosController } from './sesion-pos.controller.js';
import { SesionWebController } from './sesion-web.controller.js';
import { UsuariosPosController } from './usuarios-pos.controller.js';
import { ListadoUsuariosController } from './listado-usuarios.controller.js';
import { UsuariosWebController } from './usuarios-web.controller.js';
import { GruposWebController } from './grupos-web.controller.js';

@Module({
  providers: [LimiteSolicitudesGuard],
  imports: [AuthModule, ConfiguracionModule],
  controllers: [
    AuthController,
    SesionPosController,
    SesionWebController,
    UsuariosPosController,
    ListadoUsuariosController,
    UsuariosWebController,
    GruposWebController,
  ],
})
export class AuthHttpModule {}
