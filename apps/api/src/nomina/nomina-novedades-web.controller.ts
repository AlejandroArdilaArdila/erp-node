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
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { NovedadesService } from '@erp/domain/nomina';

/** Permisos de los menús "Listado de Novedades" (read) y "Registrar Novedades" (write). */
const VER = 'nomina.empleados.read';
const REGISTRAR = 'nomina.empleados.write';

const FORMULARIO = {
  tipo: 'licencia',
  usuario_id: 3,
  fecha_inicio: '2026-12-01',
  cantidad_dias: 3,
  fecha_regreso: '2026-12-04',
  tipo_licencia_id: 1,
  origen_id: 1,
  pago_completo: false,
  concepto: '',
  es_remunerado: 0,
  es_suspendido: 0,
  soporte: 'Sin archivo',
};

/**
 * Novedades de nómina en la aplicación web: incapacidades, licencias e inasistencias (reemplaza
 * InasistenciasApi de custom/nomina/class/api_inasistencias.class.php y los listados y borrados de
 * novedades de api_nomina.class.php). `tipo` es incapacitar, licencia o inasistencia.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/novedades')
@UseGuards(SesionWebGuard)
export class NominaNovedadesWebController {
  constructor(private readonly novedades: NovedadesService) {}

  @Get('fecha-regreso')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Fecha de regreso según la jornada del empleado (fecha-regreso)',
    description: 'excluir=1 cuenta solo días laborables del empleado; si no, días calendario.',
  })
  @ApiQuery({ name: 'usuario_id', required: false, example: 3 })
  @ApiQuery({ name: 'fecha_inicio', example: '2026-12-01' })
  @ApiQuery({ name: 'dias', example: 3 })
  @ApiQuery({ name: 'excluir', required: false, example: 1 })
  fechaRegreso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('usuario_id') usuario_id?: string,
    @Query('fecha_inicio') fecha_inicio?: string,
    @Query('dias') dias?: string,
    @Query('excluir') excluir?: string,
  ) {
    return this.novedades.fechaRegreso(actor, { usuario_id, fecha_inicio, dias, excluir });
  }

  @Post('usuarios')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Grilla de empleados con sus novedades (usuarios)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 10,
        orden: { campo: 'fullname', descendente: false },
        filtros: [{ campo: 'fullname', operador: 'contiene', valores: ['ana'] }],
      },
    },
  })
  usuarios(@UsuarioActual() actor: UsuarioAutenticado, @Body() consulta: unknown) {
    return this.novedades.usuarios(actor, consulta);
  }

  @Post('listado')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Listado de todas las novedades (listado)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        filtros: [{ campo: 'tipo_novedad', operador: 'igual', valores: ['Licencia'] }],
      },
    },
  })
  listado(@UsuarioActual() actor: UsuarioAutenticado, @Body() consulta: unknown) {
    return this.novedades.listado(actor, consulta);
  }

  @Get('empleado/:idUsuario/licencias')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Tipos de licencia y licencias del empleado (licencias; todas=1: licenses-list)',
  })
  @ApiQuery({ name: 'todas', required: false, description: '1: también los tipos inactivos' })
  licencias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Query('todas') todas?: string,
  ) {
    return this.novedades.licencias(actor, idUsuario, todas === '1' || todas === 'true');
  }

  @Get('empleado/:idUsuario/incapacidades')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Incapacidades del empleado (inability-list)' })
  incapacidades(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.novedades.incapacidades(actor, idUsuario);
  }

  @Get('empleado/:idUsuario/inasistencias')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Inasistencias del empleado (absenses-list)' })
  inasistencias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.novedades.inasistencias(actor, idUsuario);
  }

  @Get('periodo/ausencias')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Días de inasistencia e incapacidad por empleado en el período (absenses-dates)',
  })
  @ApiQuery({ name: 'inicio', example: '2026-12-01' })
  @ApiQuery({ name: 'fin', example: '2026-12-31' })
  ausencias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('inicio') inicio?: string,
    @Query('fin') fin?: string,
  ) {
    return this.novedades.ausenciasPeriodo(actor, inicio, fin);
  }

  @Get('periodo/licencias')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Días de licencia por empleado en el período (licences-without-salary)',
  })
  @ApiQuery({ name: 'inicio', example: '2026-12-01' })
  @ApiQuery({ name: 'fin', example: '2026-12-31' })
  @ApiQuery({ name: 'idUsuario', required: false })
  licenciasPeriodo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('inicio') inicio?: string,
    @Query('fin') fin?: string,
    @Query('idUsuario') idUsuario?: string,
  ) {
    return this.novedades.licenciasPeriodo(actor, inicio, fin, idUsuario);
  }

  @Post()
  @PermisoWeb(REGISTRAR)
  @ApiOperation({ summary: 'Registrar una incapacidad, licencia o inasistencia (save-novedad)' })
  @ApiBody({ schema: { example: FORMULARIO } })
  @ApiResponse({ status: 409, description: '{ error } nómina liquidada o cruce con otra novedad' })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.novedades.guardar(actor, cuerpo);
  }

  @Put(':tipo/:id')
  @PermisoWeb(REGISTRAR)
  @ApiOperation({ summary: 'Editar una novedad (update-novedad)' })
  @ApiBody({ schema: { example: { ...FORMULARIO, tipo: undefined, usuario_id: undefined } } })
  @ApiResponse({ status: 404, description: '{ error: "Registro no encontrado" }' })
  @ApiResponse({ status: 409, description: '{ error } nómina liquidada o cruce con otra novedad' })
  actualizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.novedades.actualizar(actor, tipo, id, cuerpo);
  }

  @Delete(':tipo/:id')
  @PermisoWeb(REGISTRAR)
  @ApiOperation({
    summary:
      'Eliminar una novedad (delete-novedad, inability-delete, license-delete, absense-delete)',
  })
  @ApiResponse({ status: 409, description: '{ error } la nómina del período ya está liquidada' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.novedades.eliminar(actor, tipo, id);
  }
}
