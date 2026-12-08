import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { VacacionesService } from '@erp/domain/nomina';

/** Permisos del menú "Liquidar Vacaciones" (nomina.empleados.read) y de registrar novedades. */
const VER = 'nomina.empleados.read';
const REGISTRAR = 'nomina.empleados.write';

const GRILLA = { desde: 0, cantidad: 50, orden: null, filtros: [] };

/**
 * Vacaciones de nómina en la aplicación web (reemplaza VacacionesApi de
 * custom/nomina/class/api_vacaciones.class.php). Las fórmulas son las de `prestaciones/`.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/vacaciones')
@UseGuards(SesionWebGuard)
export class NominaVacacionesWebController {
  constructor(private readonly vacaciones: VacacionesService) {}

  @Post('empleados')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Empleados con su saldo de vacaciones a hoy (listVacaciones)' })
  @ApiBody({ schema: { example: GRILLA } })
  empleados(@UsuarioActual() actor: UsuarioAutenticado, @Body() consulta: unknown) {
    return this.vacaciones.empleados(actor, consulta);
  }

  @Post()
  @HttpCode(200)
  @PermisoWeb(REGISTRAR)
  @ApiOperation({ summary: 'Registrar un lote de vacaciones (guardar)' })
  @ApiBody({
    schema: {
      example: {
        rows: [
          {
            fk_user: 3,
            inicioVacaciones: '2026-12-14',
            dias: 10,
            diasAnteriores: 0,
            vacations_worked: false,
          },
        ],
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } ya tiene vacaciones en esas fechas' })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.vacaciones.guardar(actor, cuerpo);
  }

  @Delete(':id')
  @PermisoWeb(REGISTRAR)
  @ApiOperation({ summary: 'Eliminar una vacación no pagada (eliminar)' })
  @ApiResponse({
    status: 409,
    description: '{ error } ya pagada por anticipo o en nómina validada',
  })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.vacaciones.eliminar(actor, id);
  }

  @Get('empleado/:idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Vacaciones de un empleado (vacacionesUsuario)' })
  deEmpleado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
  ) {
    return this.vacaciones.deEmpleado(actor, idUsuario);
  }

  @Post('historial')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Histórico de vacaciones (Historial)' })
  @ApiBody({ schema: { example: GRILLA } })
  historial(@UsuarioActual() actor: UsuarioAutenticado, @Body() consulta: unknown) {
    return this.vacaciones.historial(actor, consulta);
  }

  @Post('pendientes-pago')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Vacaciones pendientes de pago (vacacionesPendientesEgreso)' })
  @ApiBody({ schema: { example: GRILLA } })
  pendientesPago(@UsuarioActual() actor: UsuarioAutenticado, @Body() consulta: unknown) {
    return this.vacaciones.pendientesPago(actor, consulta);
  }

  @Post(':id/anticipo/liquidacion')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Lo que pagaría el anticipo de una vacación (liquidarAnticipoVacaciones); no registra nada',
  })
  @ApiBody({ schema: { example: { retencion: 0 } } })
  @ApiResponse({ status: 409, description: '{ error } nómina validada o cuentas sin configurar' })
  liquidarAnticipo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.vacaciones.liquidarAnticipo(actor, id, cuerpo);
  }

  @Get('festivos')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Festivos de cada año guardado (getHolidays)' })
  festivos() {
    return this.vacaciones.festivos();
  }

  @Get('estadisticas')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Cifras de las tarjetas (stats)' })
  estadisticas(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.vacaciones.estadisticas(actor);
  }
}
