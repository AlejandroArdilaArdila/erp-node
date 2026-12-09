import {
  Body,
  Controller,
  DefaultValuePipe,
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
import { LiquidacionDatosService, LiquidadorService } from '@erp/domain/nomina';

/** Permiso de modNomina para ver el liquidador ("Read objects of liquidador"). */
const VER = 'nomina.liquidador.read';

const PERIODO = [
  { name: 'inicioPeriodo', required: false, example: '01/07/2026' },
  { name: 'finPeriodo', required: false, example: '15/07/2026' },
] as const;

/**
 * Lecturas del liquidador de nómina en la aplicación web: lo que liquidador_list.php entregaba al
 * abrir y los GET de api_nomina.class.php que consulta nomina2.js. Las fechas de período van en
 * dd/mm/yyyy como en el liquidador; los montos, como texto decimal.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/liquidacion')
@UseGuards(SesionWebGuard)
export class NominaLiquidacionDatosWebController {
  constructor(
    private readonly datos: LiquidacionDatosService,
    private readonly liquidador: LiquidadorService,
  ) {}

  @Get(':id/edicion')
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Una liquidación guardada lista para editar en el liquidador web (hidratarBorrador): período, centro de costo, fecha de pago y lo digitado por empleado',
  })
  @ApiResponse({ status: 404, description: '{ error } la liquidación no existe' })
  edicion(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.liquidador.abrir(actor, id);
  }

  @Post('calcular')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Calcular la nómina del período en el servidor (lo que hacía nomina2.js): novedades, horas extra, devengos, deducciones, retención y neto por empleado. No guarda: las filas van después a POST /nominas',
  })
  @ApiBody({
    schema: {
      example: {
        anio: 2026,
        mes: 3,
        periodo: 1,
        centroCosto: 0,
        idLiquidacion: 0,
        empleados: {
          '107': {
            horas: { diurna: 2 },
            valores: { bonoOcasional: '50000' },
            retencion: { catalogos: { exentas: { '4': '100000' } } },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } período o valores inválidos' })
  calcular(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.liquidador.calcular(actor, cuerpo);
  }

  @Get('pantalla')
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Datos al abrir el liquidador (liquidador_list.php): configuración, valores por año, empleados (aData), centros de costo y la liquidación a editar',
  })
  @ApiQuery({ name: 'id', required: false, description: 'Liquidación a abrir' })
  @ApiQuery(PERIODO[0])
  @ApiQuery(PERIODO[1])
  pantalla(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('id', new DefaultValuePipe(0), ParseIntPipe) id: number,
    @Query('inicioPeriodo') inicio?: string,
    @Query('finPeriodo') fin?: string,
  ) {
    return this.datos.pantalla(actor, id, inicio, fin);
  }

  @Get('empleados/:idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Fila de un empleado para la grilla, aunque esté inactivo (empleado-grid, "Recargar empleado")',
  })
  @ApiQuery(PERIODO[0])
  @ApiQuery(PERIODO[1])
  @ApiResponse({ status: 404, description: '{ error } el empleado no existe' })
  empleado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Query('inicioPeriodo') inicio?: string,
    @Query('finPeriodo') fin?: string,
  ) {
    return this.datos.empleado(actor, idUsuario, inicio, fin);
  }

  @Get(':id/empleados')
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Empleados con fila en la liquidación, aunque hoy estén inactivos o fuera del grupo (empleados-liquidacion)',
  })
  @ApiQuery(PERIODO[0])
  @ApiQuery(PERIODO[1])
  empleadosLiquidacion(
    @Param('id', ParseIntPipe) id: number,
    @Query('inicioPeriodo') inicio?: string,
    @Query('finPeriodo') fin?: string,
  ) {
    return this.datos.empleadosLiquidacion(id, inicio, fin);
  }

  @Get(':id/borrador')
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Valores guardados por empleado en la liquidación: horas extra, ocasionales, devengos, ajustes (liquidacion-borrador)',
  })
  @ApiQuery({ name: 'fk_user', required: false })
  borrador(
    @Param('id', ParseIntPipe) id: number,
    @Query('fk_user', new DefaultValuePipe(0), ParseIntPipe) idUsuario: number,
  ) {
    return this.datos.borrador(id, idUsuario || null);
  }

  @Post('recurrentes')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Bonos y deducciones recurrentes vigentes en el período (recurrentes-periodo)',
  })
  @ApiBody({
    schema: {
      example: { fk_users: [3, 8], inicioPeriodo: '01/07/2026', finPeriodo: '15/07/2026' },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } período inválido' })
  recurrentes(@Body() cuerpo: unknown) {
    return this.datos.recurrentesPeriodo(cuerpo);
  }

  @Get('desglose-dias')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Desglose día a día de los empleados en el período (period-breakdown)',
  })
  @ApiQuery({ name: 'idUsers', example: '3,8' })
  @ApiQuery(PERIODO[0])
  @ApiQuery(PERIODO[1])
  desglose(@Query() consulta: Record<string, unknown>) {
    return this.datos.desglose(consulta);
  }

  @Get('vacaciones')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Vacaciones de los empleados en el período (checkVacations)' })
  @ApiQuery(PERIODO[0])
  @ApiQuery(PERIODO[1])
  @ApiResponse({ status: 400, description: '{ error } período inválido' })
  vacaciones(@Query() consulta: Record<string, unknown>) {
    return this.datos.vacaciones(consulta);
  }

  @Get('primas')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Prima pendiente por empleado en el semestre del período (checkPrimasPeriodo)',
  })
  @ApiQuery(PERIODO[0])
  primas(@Query() consulta: Record<string, unknown>) {
    return this.datos.primas(consulta);
  }

  @Get('intereses-cesantias')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Intereses de cesantías del año anterior por empleado (interesesCesantias)',
  })
  @ApiQuery(PERIODO[0])
  interesesCesantias(@Query() consulta: Record<string, unknown>) {
    return this.datos.interesesCesantias(consulta);
  }

  @Get('retencion/:idUsuario')
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Acumulados para el asistente de retención en la fuente (payroll/{id}/month)',
  })
  @ApiQuery({ name: 'inicioPeriodo', example: '01/07/2026' })
  @ApiQuery({ name: 'finPeriodo', example: '15/07/2026' })
  @ApiQuery({ name: 'periodSalary', required: false })
  @ApiQuery({ name: 'health', required: false })
  @ApiQuery({ name: 'pension', required: false })
  @ApiQuery({ name: 'fondoSolidaridad', required: false })
  @ApiQuery({ name: 'month', required: false })
  @ApiQuery({ name: 'period', required: false })
  @ApiQuery({ name: 'ispercent', required: false })
  @ApiQuery({ name: 'tipo_contrato', required: false })
  @ApiQuery({ name: 'withholdingmethod', required: false })
  @ApiResponse({ status: 400, description: '{ error } período inválido' })
  retencion(
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Query() consulta: Record<string, unknown>,
  ) {
    return this.datos.retencion(idUsuario, consulta);
  }

  @Get('festivos/:anio')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Festivos guardados del año (YearHolidays, sin consultar Nager.Date)' })
  festivos(@Param('anio', ParseIntPipe) anio: number) {
    return this.datos.festivos(anio);
  }
}
