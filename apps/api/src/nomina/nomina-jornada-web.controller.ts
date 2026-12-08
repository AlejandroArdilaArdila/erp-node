import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { JornadaService } from '@erp/domain/nomina';

/** Permiso de la pestaña "Perfil de Nómina", donde vive la jornada (modNomina: tabs de 'user'). */
const PERFIL = 'nomina.liquidador.write';

/**
 * Jornada horaria del empleado en la aplicación web (reemplaza JornadaApi de
 * custom/nomina/class/api_jornada.class.php). Cada operación devuelve la jornada completa
 * (jornada, segments, profiles, fcEvents, allowedDays, schedule_config), como el PHP.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/jornada')
@UseGuards(SesionWebGuard)
export class NominaJornadaWebController {
  constructor(private readonly jornada: JornadaService) {}

  @Get(':idUsuario')
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Jornada del empleado con sus franjas y el calendario (get)' })
  @ApiResponse({ status: 404, description: '{ error: "Usuario no encontrado" }' })
  ver(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.jornada.ver(actor, idUsuario);
  }

  @Post(':idUsuario/franjas')
  @PermisoWeb(PERFIL)
  @ApiOperation({
    summary:
      'Agregar una franja (add-segmento); si usaba un perfil de horario pasa a franjas propias',
  })
  @ApiBody({ schema: { example: { day_of_week: 1, time_start: '08:00', time_end: '12:00' } } })
  @ApiResponse({ status: 400, description: '{ error } día no permitido u horas inválidas' })
  @ApiResponse({ status: 409, description: '{ error } se cruza con otra franja del día' })
  agregar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.jornada.agregarFranja(actor, idUsuario, cuerpo);
  }

  @Put(':idUsuario/franjas/:idFranja')
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Cambiar una franja (update-segmento)' })
  @ApiBody({ schema: { example: { day_of_week: 1, time_start: '08:00', time_end: '12:30' } } })
  @ApiResponse({ status: 404, description: '{ error } la franja no es de este empleado' })
  modificar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('idFranja', ParseIntPipe) idFranja: number,
    @Body() cuerpo: unknown,
  ) {
    return this.jornada.modificarFranja(actor, idUsuario, idFranja, cuerpo);
  }

  @Delete(':idUsuario/franjas/:idFranja')
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Eliminar una franja (delete-segmento)' })
  @ApiResponse({ status: 404, description: '{ error } la franja no es de este empleado' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Param('idFranja', ParseIntPipe) idFranja: number,
  ) {
    return this.jornada.eliminarFranja(actor, idUsuario, idFranja);
  }

  @Put(':idUsuario/perfil-horario')
  @PermisoWeb(PERFIL)
  @ApiOperation({
    summary:
      'Asignar un perfil de horario de integrosac, o null para franjas propias (assign-profile)',
  })
  @ApiBody({ schema: { example: { profile_id: 3 } } })
  @ApiResponse({
    status: 422,
    description: '{ error: "CONFLICT", conflicting_days, message } días fuera de la semana hábil',
  })
  asignarPerfil(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.jornada.asignarPerfil(actor, idUsuario, cuerpo);
  }

  @Put(':idUsuario/activa')
  @PermisoWeb(PERFIL)
  @ApiOperation({ summary: 'Activar o desactivar la jornada (toggle)' })
  @ApiBody({ schema: { example: { active: false } } })
  activa(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Body() cuerpo: unknown,
  ) {
    return this.jornada.cambiarActiva(actor, idUsuario, cuerpo);
  }

  @Post(':idUsuario/reiniciar')
  @HttpCode(200)
  @PermisoWeb(PERFIL)
  @ApiOperation({
    summary: 'Quitar franjas y perfil de horario (reset, al cambiar la semana hábil)',
  })
  reiniciar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.jornada.reiniciar(actor, idUsuario);
  }
}
