import { AparienciaWebController } from './apariencia-web.controller.js';
import { GrillasWebController } from './grillas-web.controller.js';
import { LimiteSolicitudesGuard } from '@erp/shared';
import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ControlAccesoModule } from '@erp/domain/control-acceso';
import { AuthController } from './auth.controller.js';
import { SesionPosController } from './sesion-pos.controller.js';
import { SesionWebController } from './sesion-web.controller.js';
import { UsuariosPosController } from './usuarios-pos.controller.js';
import { ListadoUsuariosController } from './listado-usuarios.controller.js';
import { UsuariosWebController } from './usuarios-web.controller.js';
import { GruposWebController } from './grupos-web.controller.js';

@Module({
  providers: [LimiteSolicitudesGuard],
  imports: [AuthModule, ConfiguracionModule, ControlAccesoModule],
  controllers: [
    AparienciaWebController,
    AuthController,
    SesionPosController,
    SesionWebController,
    UsuariosPosController,
    ListadoUsuariosController,
    UsuariosWebController,
    GruposWebController,
    GrillasWebController,
  ],
})
export class AuthHttpModule {}
