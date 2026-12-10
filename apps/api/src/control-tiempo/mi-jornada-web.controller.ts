import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { HorasExtraJornadaService, MiJornadaService } from '@erp/domain/control-tiempo';

/** Permisos de integrostime: registro->read (ver mi jornada) y registro->write (marcar). */
const LEER = 'integrostime.registro.read';
const ESCRIBIR = 'integrostime.registro.write';

/**
 * Control de tiempo · Mi jornada (reemplaza custom/integrostime/index.php y las rutas estado,
 * turno-hoy, marcar, excepcion, horas-extra, salidas-tardias-sin-justificar,
 * justificar-salida-tardia y mi-programacion de su API) para el usuario de la sesión.
 */
@ApiTags('Web: control de tiempo')
@Controller('web/control-tiempo/mi-jornada')
@UseGuards(SesionWebGuard)
export class MiJornadaWebController {
  constructor(
    private readonly jornada: MiJornadaService,
    private readonly extras: HorasExtraJornadaService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Get()
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Estado del día: siguiente marcación, línea de tiempo, turno del rotativo y horas de hoy, la semana y el mes',
  })
  async estado(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.jornada.estado(actor, await this.sesiones.tienePermiso(actor, ESCRIBIR));
  }

  @Post('marcar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Registra la marcación (o completa la reservada por ¿Emergencia?)' })
  @ApiBody({
    schema: { example: { tipo: 1, observaciones: '', turno: 0, comentarioTurno: '' } },
  })
  @ApiResponse({
    status: 400,
    description: '{ error: "Marcación no permitida. Se esperaba: Salida jornada." }',
  })
  marcar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown, @Req() req: Request) {
    return this.jornada.marcar(actor, cuerpo, req.ip ?? '');
  }

  @Post('excepcion')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary: '¿Emergencia?: la próxima lectura de ese evento se registra sin restricciones',
  })
  @ApiBody({ schema: { example: { tipo: 4, motivo: 'Cita médica' } } })
  @ApiResponse({
    status: 400,
    description: '{ error: "Debes elegir el evento y escribir el motivo de la excepción." }',
  })
  excepcion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.jornada.excepcion(actor, cuerpo);
  }

  @Get('extras')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Horas extra de hoy, salidas tardías sin justificar y programación de turnos (rotativos)',
  })
  extrasDelDia(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.extras.extras(actor);
  }

  @Post('horas-extra')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Registra horas extra del día (quedan pendientes de aprobación)' })
  @ApiBody({
    schema: {
      example: { fecha: '2026-12-10', desde: '18:00', hasta: '19:30', actividad: 'Inventario' },
    },
  })
  @ApiResponse({
    status: 400,
    description: '{ error: "El registro de horas extra no está habilitado." }',
  })
  registrarHorasExtra(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.extras.registrar(actor, cuerpo);
  }

  @Get('horas-extra/:id')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Una solicitud de horas extra propia' })
  @ApiResponse({ status: 404, description: '{ error: "No encontrado." }' })
  horaExtra(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.extras.detalle(actor, id);
  }

  @Put('horas-extra/:id')
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Cambia una solicitud de horas extra propia que sigue pendiente' })
  @ApiBody({ schema: { example: { desde: '18:00', hasta: '19:00', actividad: 'Inventario' } } })
  @ApiResponse({
    status: 400,
    description: '{ error: "Esta solicitud ya fue aprobado y no se puede modificar." }',
  })
  actualizarHoraExtra(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.extras.actualizar(actor, id, cuerpo);
  }

  @Post('justificar-salida')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary: 'Justifica una salida tardía detectada (el rango sale de la marcación)',
  })
  @ApiBody({ schema: { example: { fecha: '2026-12-09', actividad: 'Cierre de caja' } } })
  @ApiResponse({
    status: 400,
    description: '{ error: "No hay una salida tardía sin justificar para esa fecha." }',
  })
  justificarSalida(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.extras.justificar(actor, cuerpo);
  }
}
