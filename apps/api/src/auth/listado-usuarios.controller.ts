import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  ApiKeyGuard,
  UsuarioActual,
  type UsuarioAutenticado,
  UsuariosPosService,
} from '@erp/domain/auth';
import { ConfiguracionAppPosService } from '@erp/domain/configuracion';
import { LimiteSolicitudes, LimiteSolicitudesGuard } from '@erp/shared';

/**
 * Datos que el POS descarga para trabajar sin conexión (UsuariosController y
 * ConfiguracionController de apipos): usuarios, cajas y configuración. Llevan
 * credenciales y claves (ver S1, S4, S6 y S9): límite de solicitudes, registro
 * de cada descarga y sin caché.
 */
@ApiTags('Usuarios')
@ApiSecurity('DolApiKey')
@Controller()
@UseGuards(LimiteSolicitudesGuard, ApiKeyGuard)
export class ListadoUsuariosController {
  constructor(
    private readonly usuarios: UsuariosPosService,
    private readonly configuracion: ConfiguracionAppPosService,
  ) {}

  /** Portado de UsuariosController@listarUsuariosApp (apipos). */
  @Get('api.php/integrospos/user/getUsersPos')
  @LimiteSolicitudes(30)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Usuarios activos del POS con terminal, sucursales, resoluciones y permisos',
  })
  getUsersPos(@Query() q: Record<string, unknown>, @UsuarioActual() usuario: UsuarioAutenticado) {
    return this.usuarios.listarPos(q, usuario);
  }

  /** Portado de UsuariosController@listarUsuariosONE (apipos). */
  @Get('api.php/integrosone/user/getUsersOne')
  @LimiteSolicitudes(30)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Usuarios activos de la app con permisos iapk y proveedores asignados' })
  getUsersOne(@UsuarioActual() usuario: UsuarioAutenticado) {
    return this.usuarios.listarOne(usuario);
  }

  /** Portado de ConfiguracionController@cajas (apipos). */
  @Get('api.php/integrospos/pos/cajas')
  @LimiteSolicitudes(30)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Cajas activas con almacenes, datáfono y resoluciones DIAN' })
  cajas(@UsuarioActual() usuario: UsuarioAutenticado) {
    return this.usuarios.cajas(usuario);
  }

  /** Portado de ConfiguracionController@listarConfiguracionApp (apipos). */
  @Get('api.php/integrospos/pos/configuracion')
  @LimiteSolicitudes(30)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Configuración global del POS (empresa, métodos, pasarelas, resoluciones)',
  })
  configuracionPos(@UsuarioActual() usuario: UsuarioAutenticado) {
    return this.configuracion.obtener(usuario.id);
  }
}
