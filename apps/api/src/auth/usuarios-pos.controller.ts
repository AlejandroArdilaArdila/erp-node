import { Body, Controller, HttpCode, HttpStatus, Post, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  ApiKeyGuard,
  AutorizacionPinService,
  PermisoGuard,
  RequierePermiso,
  type RespuestaAutorizacionPin,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { entradaLaravel } from '@erp/shared';

/** Usuarios del POS. Mantiene las URLs de apipos (UsuariosController). */
@ApiTags('Usuarios')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos')
@UseGuards(ApiKeyGuard, PermisoGuard)
export class UsuariosPosController {
  constructor(private readonly autorizacion: AutorizacionPinService) {}

  /** Portado de UsuariosController@autorizacion (apipos). */
  @Post('pos/autorizacion')
  @HttpCode(200)
  @RequierePermiso({
    perms: 'backend',
    subperms: 'read',
    mensaje: 'Este usuario no tiene permisos para esta acción.',
    status: HttpStatus.CONFLICT,
  })
  @ApiOperation({ summary: 'Valida el PIN de un supervisor para autorizar una acción en el POS' })
  @ApiResponse({ status: 200, description: '{ message, nombre?, status }' })
  @ApiResponse({ status: 409, description: 'Sin permiso backend o PIN no autorizado' })
  @ApiResponse({ status: 429, description: 'Demasiados intentos fallidos (S10)' })
  autorizar(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<RespuestaAutorizacionPin> {
    return this.autorizacion.autorizar(entradaLaravel(q, c), usuario.id);
  }
}
