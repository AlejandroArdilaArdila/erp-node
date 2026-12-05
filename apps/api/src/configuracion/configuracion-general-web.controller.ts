import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConfiguracionGeneralWebService } from '@erp/domain/configuracion';

/**
 * Configuración de la aplicación web: configuración general de integros (reemplaza
 * custom/integros/src/configuracion/integros_global_conf.php y su API integrosconf). Solo
 * administradores (lo revisa el servicio).
 */
@ApiTags('Web: configuración')
@Controller('web/configuracion')
@UseGuards(SesionWebGuard)
export class ConfiguracionGeneralWebController {
  constructor(private readonly general: ConfiguracionGeneralWebService) {}

  @Get('general')
  @ApiOperation({
    summary: 'Datos de la compañía, representante legal, contador y revisor fiscal, con sus listas',
  })
  @ApiResponse({ status: 403, description: '{ error } no es administrador' })
  pantalla(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.general.pantalla(actor);
  }

  @Put('general/:seccion')
  @ApiOperation({
    summary:
      'Guardar una sección (empresa | representante | contador | revisor); audita config_integros',
  })
  @ApiBody({
    schema: { example: { MAIN_INFO_NOMBRE_RP: 'Ana Pérez', MAIN_INFO_TIPO_DOC_RP: 'CC' } },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  guardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('seccion') seccion: string,
    @Body() cuerpo: unknown,
  ) {
    return this.general.guardar(actor, seccion, cuerpo);
  }
}
