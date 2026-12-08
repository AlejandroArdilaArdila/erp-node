import { Body, Controller, Get, Param, ParseIntPipe, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { HorasExtraService } from '@erp/domain/nomina';

/** Permisos de horas extra de modNomina (el menú "Horas extra pendientes" pide read). */
const VER = 'nomina.horas_extra.read';
const DECIDIR = 'nomina.horas_extra.write';

/**
 * Aprobación de horas extra en la aplicación web (reemplaza AprobacionhorasApi de
 * api_aprobacionhoras.class.php y getUserSelect de api_horasextra.class.php). Las solicitudes las
 * crea el empleado en integrostime; nómina las aprueba (con cuántas horas se pagan) o rechaza.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/horas-extra')
@UseGuards(SesionWebGuard)
export class NominaHorasExtraWebController {
  constructor(private readonly horas: HorasExtraService) {}

  @Get('pendientes')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Solicitudes pendientes de decisión (list-pendientes)' })
  @ApiQuery({ name: 'inicio', required: false, example: '2026-12-01' })
  @ApiQuery({ name: 'fin', required: false, example: '2026-12-31' })
  pendientes(@Query('inicio') inicio?: string, @Query('fin') fin?: string) {
    return this.horas.pendientes(inicio, fin);
  }

  @Get('historial')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Solicitudes aprobadas o rechazadas (list-historial)' })
  @ApiQuery({ name: 'inicio', required: false, example: '2026-12-01' })
  @ApiQuery({ name: 'fin', required: false, example: '2026-12-31' })
  historial(@Query('inicio') inicio?: string, @Query('fin') fin?: string) {
    return this.horas.historial(inicio, fin);
  }

  @Get('empleados')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Empleados de nómina para el selector, por nombre (getUserSelect)' })
  @ApiQuery({ name: 'q', required: false })
  empleados(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.horas.empleados(actor, q);
  }

  @Put(':id/aprobar')
  @PermisoWeb(DECIDIR)
  @ApiOperation({ summary: 'Aprobar con las horas que se pagan (aprobar)' })
  @ApiBody({ schema: { example: { horas_aprobadas: '2.5', comentario: 'Cierre de mes' } } })
  @ApiResponse({ status: 400, description: '{ error } horas inválidas o más de las solicitadas' })
  @ApiResponse({ status: 404, description: '{ error } la solicitud no existe' })
  @ApiResponse({ status: 409, description: '{ error: "Esta solicitud ya había sido decidida" }' })
  aprobar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.horas.aprobar(actor, id, cuerpo);
  }

  @Put(':id/rechazar')
  @PermisoWeb(DECIDIR)
  @ApiOperation({ summary: 'Rechazar: queda en 0 horas pagadas (rechazar)' })
  @ApiBody({ schema: { example: { comentario: 'No autorizadas' } } })
  @ApiResponse({ status: 404, description: '{ error } la solicitud no existe' })
  @ApiResponse({ status: 409, description: '{ error: "Esta solicitud ya había sido decidida" }' })
  rechazar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.horas.rechazar(actor, id, cuerpo);
  }
}
