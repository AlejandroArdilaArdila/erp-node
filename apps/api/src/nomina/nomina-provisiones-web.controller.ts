import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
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
import { PagosEntidadesService, PilaService, ProvisionesService } from '@erp/domain/nomina';

/** Permisos de modNomina: liquidador read/write y provisiones->auditar (Modo Dev). */
const LEER = 'nomina.liquidador.read';
const ESCRIBIR = 'nomina.liquidador.write';
const AUDITAR = 'nomina.provisiones.auditar';

/**
 * Provisiones del empleador en la aplicación web (reemplaza api_provisiones —listProvisiones,
 * stats, detalle, auditoria, recalcular, pagoEntidades/datos y /consolidado— y supplies /
 * updateSupplies de api_nomina, en custom/nomina), y pagar o anular el pago a una entidad
 * (pagoEntidades/pagar y /anular, con comprobantes de egreso), y la planilla PILA del mes
 * (pila/revisar y pila/config de api_provisiones, y la descarga pilaTxt de provisiones_card.php).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/provisiones')
@UseGuards(SesionWebGuard)
export class NominaProvisionesWebController {
  constructor(
    private readonly provisiones: ProvisionesService,
    private readonly pagos: PagosEntidadesService,
    private readonly pila: PilaService,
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

  @Post('pila/revisar')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Revisión de la planilla PILA del mes: avisos, resumen, entidades con su código PILA y configuración (pila/revisar)',
  })
  @ApiBody({ schema: { example: { year: 2026, month: 11 } } })
  @ApiResponse({ status: 400, description: '{ error: "Indica el año y el mes." }' })
  async pilaRevisar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.pila.revisar(cuerpo, await this.sesiones.tienePermiso(actor, ESCRIBIR));
  }

  @Get('pila/archivo')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Archivo plano de la planilla PILA del mes, tipo E (pilaTxt)' })
  @ApiQuery({ name: 'year' })
  @ApiQuery({ name: 'month' })
  @ApiResponse({ status: 404, description: '{ error: "No hay nómina en ese mes." }' })
  async pilaArchivo(
    @Query('year') year?: string,
    @Query('month') month?: string,
  ): Promise<StreamableFile> {
    const r = await this.pila.archivo(year, month);
    return new StreamableFile(Buffer.from(r.contenido, 'latin1'), {
      type: 'text/plain; charset=ISO-8859-1',
      disposition: `attachment; filename="${r.nombre}"; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Post('pila/config')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Guarda los códigos PILA de las entidades y los datos de la empresa para la planilla (pila/config)',
  })
  @ApiBody({
    schema: {
      example: {
        codigos: { 12: 'CCF22' },
        config: {
          actividad_arl: '1471101',
          horas_dia: '8',
          tipo_aportante: '01',
          centro_trabajo: 1,
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Entidad inválida: x" }' })
  pilaConfig(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.pila.guardarConfig(actor, cuerpo);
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
    const datos = await this.provisiones.pagoEntidades(
      actor,
      year,
      month,
      await this.sesiones.tienePermiso(actor, ESCRIBIR),
    );
    return { ...datos, config: await this.pagos.configAjustes() };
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

  @Post('pago-entidades/pagar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Paga a una entidad lo pendiente del mes (o una parte) con un egreso validado (pagoEntidades/pagar)',
  })
  @ApiBody({
    schema: {
      example: {
        anio: 2026,
        mes: 1,
        idTercero: 140,
        valor: '',
        fecha: '2026-02-10',
        metodosPago: [{ idCuenta: 1, valor: '1500000' }],
        concepto: '',
        mesCorreccion: '',
        cuentas: { AJUSTE_PESO: '53151006' },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'status 1 = bien, 2 = falta el concepto del excedente, 0 = error con msg',
  })
  pagar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.pagos.pagar(actor, cuerpo);
  }

  @Post('pago-entidades/simular')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Desglose de un pago a entidad sin guardarlo, para confirmarlo (pagoEntidades/simular)',
  })
  @ApiBody({
    schema: {
      example: { anio: 2026, mes: 1, idTercero: 140, valor: '1500300', concepto: '', cuentas: {} },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'status 1 = desglose, 2 = falta el concepto, 0 = error',
  })
  simular(@Body() cuerpo: unknown) {
    return this.pagos.simular(cuerpo);
  }

  @Post('pago-entidades/pila')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Pagar según PILA: valor de cada entidad en la planilla del mes frente a lo pendiente (pagoEntidades/pila)',
  })
  @ApiBody({ schema: { example: { anio: 2026, mes: 1 } } })
  propuestaPila(@Body() cuerpo: unknown) {
    return this.pagos.propuestaPila(cuerpo);
  }

  @Get('pago-entidades/cuentas')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Cuentas del plan de cuentas para los ajustes del pago a entidades (pagoEntidades/cuentas)',
  })
  @ApiQuery({ name: 'filtro', required: false })
  cuentas(@Query('filtro') filtro?: string) {
    return this.pagos.buscarCuentas(filtro ?? '');
  }

  @Post('pago-entidades/cerrar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Cierra el saldo pendiente de una entidad en el mes con una nota contable validada (pagoEntidades/cerrar)',
  })
  @ApiBody({
    schema: {
      example: {
        anio: 2026,
        mes: 1,
        idTercero: 140,
        fecha: '2026-02-10',
        observacion: 'La planilla salió menor',
        cuenta: '42505005',
      },
    },
  })
  @ApiResponse({ status: 200, description: 'status 1 = bien, 0 = error con msg' })
  cerrar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.pagos.cerrarDiferencia(actor, cuerpo);
  }

  @Post('pago-entidades/cierre/:idNota/anular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Anula la nota de un cierre de diferencia; el saldo vuelve a pendiente (pagoEntidades/anular con fk_nota)',
  })
  @ApiResponse({ status: 200, description: 'status 1 = bien, 0 = error con msg' })
  anularCierre(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idNota', ParseIntPipe) idNota: number,
  ) {
    return this.pagos.anularCierre(actor, idNota);
  }

  @Post('pago-entidades/:idEgreso/anular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Anula el egreso de un pago a entidad; lo pagado vuelve a pendiente (pagoEntidades/anular)',
  })
  @ApiResponse({ status: 200, description: 'status 1 = bien, 0 = error con msg' })
  anular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idEgreso', ParseIntPipe) idEgreso: number,
  ) {
    return this.pagos.anular(actor, idEgreso);
  }
}
