import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { CuentasCorreoService } from '@erp/domain/correo';

/**
 * Administración · Correo: cuentas de envío (SMTP, Microsoft 365 Graph, Google Workspace), cuenta
 * por defecto y por tipo de documento, y correo de prueba. Solo administradores (lo revisa el
 * servicio). Los secretos nunca se devuelven.
 */
@ApiTags('Web: correo')
@Controller('web/correo')
@UseGuards(SesionWebGuard)
export class CorreoWebController {
  constructor(private readonly cuentas: CuentasCorreoService) {}

  @Get('cuentas')
  @ApiOperation({ summary: 'Cuentas (sin secretos), tipos de documento con su cuenta y límites' })
  @ApiResponse({ status: 403, description: '{ error: "Solo el administrador…" }' })
  estado(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.cuentas.estado(actor);
  }

  @Post('cuentas')
  @ApiOperation({ summary: 'Crea una cuenta (la primera queda por defecto)' })
  @ApiBody({
    schema: {
      example: {
        proveedor: 'graph',
        nombre: 'Facturación',
        remitente: 'facturacion@empresa.com',
        nombreRemitente: 'Empresa S.A.S.',
        responderA: '',
        activa: true,
        tenant: 'empresa.onmicrosoft.com',
        clienteId: '00000000-0000-0000-0000-000000000000',
        secreto: '********',
      },
    },
  })
  crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cuentas.crear(actor, cuerpo);
  }

  @Put('cuentas/:id')
  @ApiOperation({ summary: 'Edita una cuenta; un secreto vacío conserva el guardado' })
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuentas.editar(actor, id, cuerpo);
  }

  @Delete('cuentas/:id')
  @ApiOperation({ summary: 'Elimina una cuenta (no la por defecto si hay otras)' })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cuentas.eliminar(actor, id);
  }

  @Put('cuentas/:id/por-defecto')
  @ApiOperation({ summary: 'Marca la cuenta por defecto' })
  porDefecto(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cuentas.porDefecto(actor, id);
  }

  @Post('cuentas/:id/probar')
  @ApiOperation({ summary: 'Envía un correo de prueba con la cuenta y guarda el resultado' })
  @ApiBody({ schema: { example: { para: 'yo@empresa.com' } } })
  @ApiResponse({ status: 201, description: '{ ok: true|false, mensaje }' })
  probar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuentas.probar(actor, id, cuerpo);
  }

  @Put('usos')
  @ApiOperation({ summary: 'Desde qué cuenta sale un tipo de documento (null = la por defecto)' })
  @ApiBody({ schema: { example: { tipo: 'factura', idCuenta: 2 } } })
  asignarUso(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cuentas.asignarUso(actor, cuerpo);
  }
}
