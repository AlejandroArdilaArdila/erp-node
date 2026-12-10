import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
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
import { periodoTiempo, RegistrosTiempoService } from '@erp/domain/control-tiempo';

/** Período y filtros de la cabecera, en la query string. */
const conPeriodo = () =>
  applyDecorators(
    ApiQuery({ name: 'desde', example: '2026-12-01' }),
    ApiQuery({ name: 'hasta', example: '2026-12-31' }),
    ApiQuery({ name: 'empleado', required: false, description: 'Id del usuario' }),
    ApiQuery({ name: 'rotativo', required: false, enum: ['0', '1'] }),
  );

/**
 * Control de tiempo · Registros (reemplaza custom/integrostime/registros_list.php y
 * registros_list_ajax.php salvo importar eventos del lector). Permiso "Ver todos los registros".
 */
@ApiTags('Web: control de tiempo')
@Controller('web/control-tiempo/registros')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrostime.admin.read')
export class RegistrosTiempoWebController {
  constructor(private readonly registros: RegistrosTiempoService) {}

  @Get('catalogos')
  @ApiOperation({ summary: 'Tipos de marcación y empleados activos (filtros)' })
  catalogos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.registros.catalogos(actor.entity);
  }

  @Get('tarjetas')
  @conPeriodo()
  @ApiOperation({ summary: 'Registros, con alerta, empleados e intentos fallidos del período' })
  tarjetas(@Query() q: unknown) {
    return this.registros.tarjetas(periodoTiempo(q));
  }

  @Post('consulta')
  @HttpCode(200)
  @conPeriodo()
  @ApiOperation({ summary: 'Marcaciones del período (grilla)' })
  @ApiBody({ schema: { example: { desde: 0, cantidad: 50, filtros: [] } } })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query() q: unknown,
    @Body() cuerpo: unknown,
  ) {
    return this.registros.registros(periodoTiempo(q), actor.entity, cuerpo);
  }

  @Post('intentos')
  @HttpCode(200)
  @conPeriodo()
  @ApiOperation({ summary: 'Intentos de marcación, registrados o rechazados (grilla)' })
  @ApiBody({ schema: { example: { desde: 0, cantidad: 50, filtros: [] } } })
  intentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query() q: unknown,
    @Body() cuerpo: unknown,
  ) {
    return this.registros.intentos(periodoTiempo(q), actor.entity, cuerpo);
  }

  @Get('por-dia')
  @conPeriodo()
  @ApiOperation({ summary: 'Un día por fila y empleado: marcas, almuerzo y horas netas' })
  porDia(@UsuarioActual() actor: UsuarioAutenticado, @Query() q: unknown) {
    return this.registros.porDia(periodoTiempo(q), actor.entity);
  }

  @Get('por-empleado')
  @conPeriodo()
  @ApiOperation({ summary: 'Un empleado por fila: días, horas netas y cumplimiento' })
  porEmpleado(@UsuarioActual() actor: UsuarioAutenticado, @Query() q: unknown) {
    return this.registros.porEmpleado(periodoTiempo(q), actor.entity);
  }

  @Delete(':id')
  @PermisoWeb('integrostime.admin.delete')
  @ApiOperation({ summary: 'Eliminar (anular) una marcación' })
  @ApiResponse({ status: 404, description: '{ error } no existe o ya estaba eliminada' })
  eliminar(@Param('id', ParseIntPipe) id: number) {
    return this.registros.anular(id);
  }
}
