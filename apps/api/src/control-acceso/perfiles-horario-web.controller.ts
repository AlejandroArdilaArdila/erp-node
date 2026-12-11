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
import { PerfilesHorarioService } from '@erp/domain/control-acceso';

/**
 * Administración · Perfiles de horario (reemplaza custom/integrosac/admin/schedules.php): el
 * horario semanal de acceso y las marcaciones esperadas de cada día. Solo administradores (lo
 * revisa el servicio).
 */
@ApiTags('Web: control de acceso')
@Controller('web/control-acceso/perfiles')
@UseGuards(SesionWebGuard)
export class PerfilesHorarioWebController {
  constructor(private readonly perfiles: PerfilesHorarioService) {}

  @Get()
  @ApiOperation({
    summary: 'Perfiles con sus días y usuarios, y los tipos de marcación de Control de tiempo',
  })
  listar(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.perfiles.listar(actor);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Horario de la semana del perfil, con minutos por día' })
  @ApiResponse({ status: 404, description: '{ error: "El perfil de horario no existe." }' })
  detalle(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.perfiles.detalle(actor, id);
  }

  @Post()
  @ApiOperation({ summary: 'Crea un perfil (sin días: quedan sin acceso hasta armarlos)' })
  @ApiBody({ schema: { example: { nombre: 'Administrativo', descripcion: 'Lunes a viernes' } } })
  crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.perfiles.crear(actor, cuerpo);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Cambia el nombre y la descripción del perfil' })
  @ApiBody({ schema: { example: { nombre: 'Administrativo', descripcion: '' } } })
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.perfiles.editar(actor, id, cuerpo);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Elimina el perfil (si no lo usan usuarios ni jornadas de nómina)' })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.perfiles.eliminar(actor, id);
  }

  @Put(':id/dias')
  @ApiOperation({
    summary: 'Guarda la franja de uno o varios días, reemplazando lo que tenían (todo o nada)',
  })
  @ApiBody({
    schema: {
      example: {
        dias: [1, 2, 3, 4, 5],
        marcaciones: [
          { idTipo: 1, hora: '08:00', toleranciaMin: 10, toleranciaMarcacionMin: 0 },
          { idTipo: 6, hora: '17:00', toleranciaMin: 0, toleranciaMarcacionMin: 0 },
        ],
      },
    },
  })
  guardarDias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.perfiles.guardarDias(actor, id, cuerpo);
  }

  @Post(':id/dias/quitar')
  @ApiOperation({ summary: 'Deja sin horario (sin acceso) los días indicados' })
  @ApiBody({ schema: { example: { dias: [6, 0] } } })
  quitarDias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.perfiles.quitarDias(actor, id, cuerpo);
  }
}
