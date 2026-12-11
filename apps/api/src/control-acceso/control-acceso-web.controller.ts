import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { ControlAccesoService, ControlHorarioService } from '@erp/domain/control-acceso';
import type { Request } from 'express';

/**
 * Administración · Control de acceso (reemplaza custom/integrosac/admin/setup.php y logs.php):
 * IPs autorizadas, quién entra desde cualquier IP, el interruptor del control y el registro de
 * accesos. Solo administradores (lo revisa el servicio).
 */
@ApiTags('Web: control de acceso')
@Controller('web/control-acceso')
@UseGuards(SesionWebGuard)
export class ControlAccesoWebController {
  constructor(
    private readonly acceso: ControlAccesoService,
    private readonly horario: ControlHorarioService,
  ) {}

  @Get('horario')
  @ApiOperation({
    summary:
      'Control por horario: interruptor, minutos de aviso antes del cierre, «Acceso 24 horas» para quien no tenga horario y cuántos usuarios no tienen horario',
  })
  leerHorario(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.horario.leer(actor);
  }

  @Put('horario')
  @ApiOperation({ summary: 'Guarda la configuración del control por horario' })
  @ApiBody({ schema: { example: { activo: true, avisoMinutos: 10, nuevos24h: true } } })
  @ApiResponse({
    status: 400,
    description: '{ error: "2 usuarios no tienen horario y no podrían entrar…" }',
  })
  guardarHorario(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.horario.guardar(actor, cuerpo);
  }

  @Post('horario/acceso-24h')
  @ApiOperation({
    summary: 'Pasa a todos los usuarios activos (sin administración) al perfil «Acceso 24 horas»',
  })
  pasarTodosA24h(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.horario.pasarTodosA24h(actor);
  }

  @Get()
  @ApiOperation({
    summary:
      'Configuración, IP de quien consulta (y si está autorizada), IPs autorizadas y usuarios con su permiso de entrar desde cualquier IP',
  })
  @ApiResponse({ status: 403, description: '{ error: "Solo el administrador…" }' })
  leer(@UsuarioActual() actor: UsuarioAutenticado, @Req() req: Request) {
    return this.acceso.leer(actor, req.ip ?? null);
  }

  @Put()
  @ApiOperation({
    summary:
      'Guarda el interruptor del control por IP, si se registran los intentos y el mensaje al bloquear',
  })
  @ApiBody({ schema: { example: { activo: true, registrar: true, mensaje: '' } } })
  @ApiResponse({
    status: 400,
    description: '{ error: "Agregue y active al menos una IP autorizada antes de encender…" }',
  })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.acceso.guardar(actor, cuerpo);
  }

  @Post('ips')
  @ApiOperation({ summary: 'Autoriza una IP (IPv4 o IPv6) o un rango CIDR' })
  @ApiBody({ schema: { example: { ip: '190.25.10.0/24', etiqueta: 'Sede principal' } } })
  crearIp(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.acceso.crearIp(actor, cuerpo);
  }

  @Put('ips/:id')
  @ApiOperation({ summary: 'Cambia la descripción de una IP o la activa/desactiva' })
  @ApiBody({ schema: { example: { etiqueta: 'Caja 2', activa: false } } })
  editarIp(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.acceso.editarIp(actor, id, cuerpo);
  }

  @Delete('ips/:id')
  @ApiOperation({ summary: 'Quita una IP de la lista' })
  eliminarIp(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.acceso.eliminarIp(actor, id);
  }

  @Put('usuarios/:id/cualquier-ip')
  @ApiOperation({ summary: 'Permite (o no) que el usuario entre desde cualquier IP' })
  @ApiBody({ schema: { example: { valor: true } } })
  cualquierIp(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.acceso.cualquierIp(actor, id, cuerpo);
  }

  @Get('registros')
  @ApiOperation({ summary: 'Registro de accesos de un rango de días (máximo un año, 5.000 filas)' })
  @ApiQuery({ name: 'desde', example: '2026-12-01' })
  @ApiQuery({ name: 'hasta', example: '2026-12-11' })
  registros(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('desde') desde: unknown,
    @Query('hasta') hasta: unknown,
  ) {
    return this.acceso.registros(actor, desde, hasta);
  }

  @Delete('registros')
  @ApiOperation({ summary: 'Borra los registros anteriores a un día' })
  @ApiQuery({ name: 'antesDe', example: '2026-06-01' })
  borrarRegistros(@UsuarioActual() actor: UsuarioAutenticado, @Query('antesDe') antesDe: unknown) {
    return this.acceso.borrarRegistros(actor, antesDe);
  }
}
