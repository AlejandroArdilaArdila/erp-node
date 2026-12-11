import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { LibroVacacionesService, PERMISO_APROBAR_VACACIONES } from '@erp/domain/nomina';

/**
 * Libro de vacaciones en la aplicación web (reemplaza LibrovacacionesApi de
 * custom/nomina/class/api_librovacaciones.class.php). Como en el ERP clásico, cualquier usuario
 * con sesión maneja sus propias solicitudes; `nomina.vacaciones.aprobar` deja ver todas,
 * registrar a nombre de otro, aprobar, sugerir otra fecha y rechazar. El permiso se revisa en el
 * servicio (por eso aquí no hay @PermisoWeb).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/libro-vacaciones')
@UseGuards(SesionWebGuard)
export class NominaLibroVacacionesWebController {
  constructor(
    private readonly libro: LibroVacacionesService,
    private readonly sesiones: SesionWebService,
  ) {}

  private puede(actor: UsuarioAutenticado): Promise<boolean> {
    return this.sesiones.tienePermiso(actor, PERMISO_APROBAR_VACACIONES);
  }

  @Post('contexto')
  @HttpCode(200)
  @ApiOperation({ summary: 'Empleado, saldo y solicitudes (propias, u otro empleado con aprobar)' })
  @ApiBody({ schema: { example: { fk_user: 0 } } })
  async contexto(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.contexto(actor, await this.puede(actor), cuerpo);
  }

  @Post('calcular')
  @HttpCode(200)
  @ApiOperation({ summary: 'Último día, regreso y avisos para unas fechas, sin guardar' })
  @ApiBody({ schema: { example: { fk_user: 0, inicio: '2026-12-14', dias: 10, excluir: 0 } } })
  async calcular(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.calcular(actor, await this.puede(actor), cuerpo);
  }

  @Post('crear')
  @HttpCode(200)
  @ApiOperation({ summary: 'Nueva solicitud (queda pendiente)' })
  @ApiBody({
    schema: { example: { fk_user: 0, inicio: '2026-12-14', dias: 10, comentario: '' } },
  })
  @ApiResponse({ status: 400, description: '{ error } fechas inválidas, cruce o fecha pasada' })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.crear(actor, await this.puede(actor), cuerpo);
  }

  @Post('proponer')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cambiar las fechas de una pendiente o responder una sugerencia' })
  @ApiBody({ schema: { example: { id: 12, inicio: '2027-01-11', dias: 10, comentario: '' } } })
  async proponer(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.proponer(actor, await this.puede(actor), cuerpo);
  }

  @Post('aceptar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Aceptar la fecha sugerida (queda aprobada con esas fechas)' })
  @ApiBody({ schema: { example: { id: 12 } } })
  async aceptar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.aceptar(actor, await this.puede(actor), cuerpo);
  }

  @Post('cancelar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancelar una solicitud que aún no se liquida' })
  @ApiBody({ schema: { example: { id: 12, comentario: '' } } })
  async cancelar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.cancelar(actor, await this.puede(actor), cuerpo);
  }

  @Post('historial')
  @HttpCode(200)
  @ApiOperation({ summary: 'Pasos de una solicitud' })
  @ApiBody({ schema: { example: { id: 12 } } })
  async historial(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.historial(actor, await this.puede(actor), cuerpo);
  }

  @Post('bandeja')
  @HttpCode(200)
  @ApiOperation({ summary: 'Bandeja de aprobación (abiertas con cruces, o historial)' })
  @ApiBody({ schema: { example: { historial: false } } })
  @ApiResponse({ status: 403, description: '{ error } sin nomina.vacaciones.aprobar' })
  async bandeja(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.bandeja(actor, await this.puede(actor), cuerpo);
  }

  @Post('aprobar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Aprobar las fechas pedidas (no crea la vacación: queda precargada en Crear vacaciones)',
  })
  @ApiBody({ schema: { example: { id: 12, comentario: '' } } })
  @ApiResponse({ status: 409, description: '{ error } la solicitud cambió mientras se revisaba' })
  async aprobar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.aprobar(actor, await this.puede(actor), cuerpo);
  }

  @Post('sugerir')
  @HttpCode(200)
  @ApiOperation({ summary: 'Sugerir otra fecha' })
  @ApiBody({ schema: { example: { id: 12, inicio: '2027-01-11', dias: 10, comentario: '' } } })
  async sugerir(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.sugerir(actor, await this.puede(actor), cuerpo);
  }

  @Post('rechazar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rechazar (exige motivo)' })
  @ApiBody({ schema: { example: { id: 12, comentario: 'Temporada alta' } } })
  async rechazar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.rechazar(actor, await this.puede(actor), cuerpo);
  }

  @Post('calendario')
  @HttpCode(200)
  @ApiOperation({ summary: 'Calendario del equipo (por centro de costo) en un rango' })
  @ApiBody({
    schema: { example: { desde: '2026-12-01', hasta: '2026-12-31', fk_centro_costo: 0 } },
  })
  async calendario(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.libro.calendario(actor, await this.puede(actor), cuerpo);
  }

  @Get('empleados')
  @ApiOperation({ summary: 'Empleados de nómina (registrar por otro y filtro de centros)' })
  async empleados(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.libro.empleados(actor, await this.puede(actor));
  }
}
