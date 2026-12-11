import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { HorariosUsuarioService } from '@erp/domain/control-acceso';

/**
 * Administración · Horarios de usuarios (reemplaza custom/integrosac/admin/users_schedule.php) y
 * «Mi horario» (my_schedule.php). Configurar es solo de administradores (lo revisa el servicio).
 */
@ApiTags('Web: control de acceso')
@Controller('web/control-acceso')
@UseGuards(SesionWebGuard)
export class HorariosUsuarioWebController {
  constructor(private readonly horarios: HorariosUsuarioService) {}

  @Get('mi-horario')
  @ApiOperation({ summary: 'Horario de quien consulta y si está dentro de él ahora' })
  miHorario(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.horarios.miHorario(actor);
  }

  @Get('usuarios')
  @ApiOperation({ summary: 'Usuarios activos con su horario (perfil, propio, apagado o sin)' })
  listar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.horarios.listar(actor);
  }

  @Get('usuarios/:id')
  @ApiOperation({ summary: 'Semana que se le aplica al usuario, sus franjas propias y su estado' })
  detalle(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.horarios.detalle(actor, id);
  }

  @Put('usuarios/:id/horario')
  @ApiOperation({ summary: 'Sin horario, con un perfil o con horario propio' })
  @ApiBody({ schema: { example: { modo: 'perfil', idPerfil: 3 } } })
  asignar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.horarios.asignar(actor, id, cuerpo);
  }

  @Put('usuarios/:id/activo')
  @ApiOperation({ summary: 'Enciende o apaga el horario del usuario sin perderlo' })
  @ApiBody({ schema: { example: { activo: false } } })
  activar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.horarios.activar(actor, id, cuerpo);
  }

  @Put('usuarios/:id/dias')
  @ApiOperation({ summary: 'Franjas propias de uno o varios días (reemplaza las que tenían)' })
  @ApiBody({
    schema: {
      example: {
        dias: [1, 2, 3, 4, 5],
        franjas: [
          { inicio: '07:00', fin: '12:00' },
          { inicio: '14:00', fin: '18:00' },
        ],
      },
    },
  })
  guardarDias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.horarios.guardarDias(actor, id, cuerpo);
  }

  @Post('usuarios/:id/dias/quitar')
  @ApiOperation({ summary: 'Deja sin acceso los días indicados del horario propio' })
  @ApiBody({ schema: { example: { dias: [0] } } })
  quitarDias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.horarios.quitarDias(actor, id, cuerpo);
  }
}
