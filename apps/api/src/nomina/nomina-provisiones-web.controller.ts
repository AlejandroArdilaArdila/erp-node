import {
  Body,
  Controller,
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
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { ProvisionesService } from '@erp/domain/nomina';

/** Permisos de modNomina: liquidador read/write y provisiones->auditar (Modo Dev). */
const LEER = 'nomina.liquidador.read';
const ESCRIBIR = 'nomina.liquidador.write';
const AUDITAR = 'nomina.provisiones.auditar';

/**
 * Provisiones del empleador en la aplicación web (reemplaza api_provisiones —listProvisiones,
 * stats, detalle, auditoria, recalcular, pagoEntidades/datos y /consolidado— y supplies /
 * updateSupplies de api_nomina, en custom/nomina). Pagar o anular a una entidad (egresos) y la
 * PILA van con contabilidad y la etapa 5.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/provisiones')
@UseGuards(SesionWebGuard)
export class NominaProvisionesWebController {
  constructor(
    private readonly provisiones: ProvisionesService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Post('consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Listado de provisiones mensuales (listProvisiones), con el estado de la nómina',
  })
  @ApiBody({ schema: { example: { year: 2026, month: 0, desde: 0, cantidad: 100 } } })
  listar(@Body() cuerpo: unknown) {
    return this.provisiones.listar(cuerpo);
  }

  @Get('estadisticas')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Resumen del año para las tarjetas (stats)' })
  @ApiQuery({ name: 'year', required: false })
  estadisticas(@Query('year') year?: string) {
    return this.provisiones.estadisticas(year);
  }

  @Get('detalle')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Provisiones del mes o de una liquidación, con la explicación de cada valor (detalle)',
  })
  @ApiQuery({ name: 'year' })
  @ApiQuery({ name: 'month' })
  @ApiQuery({ name: 'liquidacion', required: false })
  @ApiResponse({ status: 400, description: '{ error: "Indica el año y el mes." }' })
  detalle(
    @Query('year') year?: string,
    @Query('month') month?: string,
    @Query('liquidacion') liquidacion?: string,
  ) {
    return this.provisiones.detalle(year, month, liquidacion);
  }

  @Get('auditoria')
  @PermisoWeb(AUDITAR)
  @ApiOperation({
    summary: 'Guardado / esperado / contabilizado por concepto (auditoria, Modo Dev)',
  })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'month', required: false })
  auditoria(@Query('year') year?: string, @Query('month') month?: string) {
    return this.provisiones.auditoria(year, month);
  }

  @Post('recalcular')
  @HttpCode(200)
  @PermisoWeb(AUDITAR)
  @ApiOperation({
    summary:
      'Recalcular la fila APR de un mes o de todos los que difieren (recalcular, Modo Dev); no toca asientos',
  })
  @ApiBody({ schema: { example: { year: 2026, month: 12 } } })
  recalcular(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.provisiones.recalcular(actor, cuerpo);
  }

  @Post('recalcular-por-nomina')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary: 'Recalcular la provisión del mes después de guardar la nómina (supplies)',
  })
  @ApiBody({ schema: { example: { starttimepayroll: '01/12/2026', status: 1 } } })
  recalcularPorNomina(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.provisiones.recalcularPorNomina(actor, cuerpo);
  }

  @Get(':id/vista-previa')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Cómo quedaría la fila APR recalculada (updateSupplies con html=1)' })
  @ApiResponse({ status: 404, description: '{ error: "No se encontró la provisión" }' })
  vistaPrevia(@Param('id', ParseIntPipe) id: number) {
    return this.provisiones.vistaPrevia(id);
  }

  @Post(':id/recalcular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Recalcular la fila APR por su id (updateSupplies)' })
  @ApiResponse({ status: 404, description: '{ error: "No se encontró la provisión" }' })
  recalcularPorId(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.provisiones.recalcularPorId(actor, id);
  }

  @Get('pago-entidades')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Entidades a las que la nómina del mes les debe: causado, pagado y pendiente (pagoEntidades/datos)',
  })
  @ApiQuery({ name: 'year' })
  @ApiQuery({ name: 'month' })
  async pagoEntidades(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    return this.provisiones.pagoEntidades(
      actor,
      year,
      month,
      await this.sesiones.tienePermiso(actor, ESCRIBIR),
    );
  }

  @Get('pago-entidades/consolidado')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Lo que se debe a cada entidad, todos los meses del año (pagoEntidades/consolidado)',
  })
  @ApiQuery({ name: 'anio', required: false, description: '0 = todos los años' })
  async consolidado(@UsuarioActual() actor: UsuarioAutenticado, @Query('anio') anio?: string) {
    return this.provisiones.consolidado(anio, await this.sesiones.tienePermiso(actor, ESCRIBIR));
  }
}
