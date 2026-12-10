import { Body, Controller, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { LectorConfigService, LectorService } from '@erp/domain/control-tiempo';

/**
 * Control de tiempo · Configuración del lector (reemplaza custom/integrostime/admin/dispositivo.php
 * y admin/dispositivo_ajax.php). Solo administradores, como el ERP actual (lo revisa el servicio).
 * Las pruebas y los mensajes se encolan: el agente local los lleva al lector.
 */
@ApiTags('Web: control de tiempo')
@Controller('web/control-tiempo/lector/configuracion')
@UseGuards(SesionWebGuard)
export class LectorConfigWebController {
  constructor(
    private readonly config: LectorConfigService,
    private readonly lector: LectorService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Conexión, reglas y mensajes del lector (nunca devuelve la clave)' })
  @ApiResponse({ status: 403, description: '{ error: "No autorizado" } no es administrador' })
  configuracion(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.config.configuracion(actor);
  }

  @Put('conexion')
  @ApiOperation({
    summary: 'Guarda IP, puerto, HTTPS, usuario, clave (vacía la conserva), FDID y método',
  })
  @ApiBody({
    schema: {
      example: {
        host: '192.168.1.100',
        puerto: 80,
        https: false,
        usuario: 'admin',
        clave: '',
        fdidRostro: 1,
        modoVerificacion: 'faceOrFpOrCardOrPw',
      },
    },
  })
  guardarConexion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.config.guardarConexion(actor, cuerpo);
  }

  @Put('reglas')
  @ApiOperation({
    summary: 'Guarda las reglas de marcación (imagen, intervalo, horas extra, correos)',
  })
  guardarReglas(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.config.guardarReglas(actor, cuerpo);
  }

  @Post('mensajes')
  @HttpCode(200)
  @ApiOperation({ summary: 'Guarda los mensajes en pantalla y encola configurar_prompt' })
  @ApiBody({
    schema: {
      example: { activos: true, exito: 'Bienvenido', fallo: 'Rechazado', desconocido: '' },
    },
  })
  guardarMensajes(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.config.guardarMensajes(actor, cuerpo);
  }

  @Post('probar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Encola test_ping o test_conexion para el agente local' })
  @ApiBody({ schema: { example: { tipo: 'test_conexion' } } })
  probar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.config.probar(actor, cuerpo);
  }

  @Post('eliminar-empleados')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Desvincula a todos los empleados del lector salvo los administradores del equipo',
  })
  eliminarEmpleados(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.lector.desvincularTodos(actor);
  }
}
