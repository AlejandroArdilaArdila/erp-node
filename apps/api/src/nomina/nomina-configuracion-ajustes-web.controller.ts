import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { NominaAjustesService } from '@erp/domain/nomina';

/**
 * Ajustes del módulo de nómina en la aplicación web (reemplaza custom/nomina/admin/setup.php). Solo
 * administradores, como la página (lo revisa el servicio).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/ajustes')
@UseGuards(SesionWebGuard)
export class NominaConfiguracionAjustesWebController {
  constructor(private readonly ajustes: NominaAjustesService) {}

  @Get()
  @ApiOperation({ summary: 'Constantes del módulo por sección, con sus listas' })
  @ApiResponse({ status: 403, description: '{ error } no es administrador' })
  pantalla(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.ajustes.pantalla(actor);
  }

  @Put(':seccion')
  @ApiOperation({
    summary:
      'Guardar una sección (general | provisiones | seguridad-social | parafiscales | nomina-electronica | certificado); solo las claves enviadas; audita config_nomina',
  })
  @ApiBody({ schema: { example: { SALARIO_MINIMO: '1423500', NOMINA_CIUDAD_EMPRESA: '15001' } } })
  @ApiResponse({ status: 400, description: '{ error } sección o valor inválido' })
  guardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('seccion') seccion: string,
    @Body() cuerpo: unknown,
  ) {
    return this.ajustes.guardar(actor, seccion, cuerpo);
  }
}
