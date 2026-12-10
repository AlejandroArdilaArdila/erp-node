import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { MiJornadaService } from '@erp/domain/control-tiempo';

/** Permisos de integrostime: registro->read (ver mi jornada) y registro->write (marcar). */
const LEER = 'integrostime.registro.read';
const ESCRIBIR = 'integrostime.registro.write';

/**
 * Control de tiempo · Mi jornada (reemplaza custom/integrostime/index.php y las rutas estado,
 * turno-hoy, marcar y excepcion de su API) para el usuario de la sesión.
 */
@ApiTags('Web: control de tiempo')
@Controller('web/control-tiempo/mi-jornada')
@UseGuards(SesionWebGuard)
export class MiJornadaWebController {
  constructor(
    private readonly jornada: MiJornadaService,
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
}
