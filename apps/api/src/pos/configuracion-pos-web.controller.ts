import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  ConfiguracionPosWebService,
  type FormularioConfiguracionPos,
  type ResultadoConfiguracionPos,
} from '@erp/domain/pos';

/**
 * Configuración del POS de la aplicación web (reemplaza custom/integrospos/admin/pos.php y
 * backend/setPosConfig.php). Solo administradores, como en integros (lo revisa el servicio).
 */
@ApiTags('Web: configuración del POS')
@Controller('web/configuracion-pos')
@UseGuards(SesionWebGuard)
export class ConfiguracionPosWebController {
  constructor(private readonly configuracion: ConfiguracionPosWebService) {}

  @Get()
  @ApiOperation({ summary: 'Parámetros del POS con sus valores y opciones' })
  @ApiResponse({ status: 403, description: '{ error } no es administrador' })
  formulario(@UsuarioActual() actor: UsuarioAutenticado): Promise<FormularioConfiguracionPos> {
    return this.configuracion.formulario(actor);
  }

  @Get('clientes')
  @ApiOperation({
    summary: 'Buscar clientes para el cliente predeterminado (?q=nombre o documento)',
  })
  clientes(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.configuracion.buscarClientes(actor, q ?? '');
  }

  @Put()
  @ApiOperation({
    summary:
      'Guardar parámetros (solo los enviados). Audita (config_pos) y avisa a las cajas (ConfiguracionPOSCambiada)',
  })
  @ApiBody({ schema: { example: { valores: { VENTAS_SIN_STOCK: '1', ALTO_FILAS: '40' } } } })
  @ApiResponse({ status: 400, description: '{ error } valor inválido' })
  guardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardar(actor, cuerpo);
  }

  @Get('facturacion')
  @ApiOperation({ summary: 'Interruptor y color del POS por tipo de facturación' })
  facturacion(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.configuracion.facturacion(actor);
  }

  @Put('facturacion')
  @ApiOperation({
    summary: 'Guardar el interruptor y el color de un tipo de facturación (avisa a las cajas)',
  })
  @ApiBody({
    schema: { example: { constante: 'FACTURA_POS', activo: true, color: '#1f3a93ff' } },
  })
  guardarFacturacion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardarFacturacion(actor, cuerpo);
  }
}
