import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { PrimasService } from '@erp/domain/nomina';

/**
 * Permisos del liquidador (modNomina): la prima es dinero de nómina. El menú "Liquidar Prima" de
 * Dolibarr se veía con empleados.read y la API no pedía nada.
 */
const LEER = 'nomina.liquidador.read';
const ESCRIBIR = 'nomina.liquidador.write';
const BORRAR = 'nomina.liquidador.delete';

/**
 * Primas de servicios en la aplicación web (reemplaza custom/nomina/class/api_primas.class.php:
 * listPrimasUsuarios, guardar, primasPendientesEgreso, Historial, eliminar, anticiposPrima,
 * liquidarAnticipoPrima, getMetodosPago y stats). Los pagos con egreso (registrarEgresoPrima,
 * registrarAnticipoPrima, anularAnticipoPrima) y el Excel van con la contabilidad de nómina.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/primas')
@UseGuards(SesionWebGuard)
export class NominaPrimasWebController {
  constructor(private readonly primas: PrimasService) {}

  @Post('pendientes/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Empleados con prima del semestre por registrar, con días, base y valor (listPrimasUsuarios)',
  })
  @ApiBody({ schema: { example: { year: 2026, semestre: 1, desde: 0, cantidad: 100 } } })
  pendientes(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.primas.pendientesDeRegistrar(actor, cuerpo);
  }

  @Post()
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Registrar la prima del semestre (guardar): el servidor recalcula días y valor; del pedido solo la base manual y la nota',
  })
  @ApiBody({
    schema: {
      example: { year: 2026, semestre: 1, aData: [{ idUser: 3, base: 2249095, annotation: '' }] },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } ya registrada o el empleado no la causa' })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos o falta la cuenta del rol' })
  registrar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.primas.registrar(actor, cuerpo);
  }

  @Post('eliminar')
  @HttpCode(200)
  @PermisoWeb(BORRAR)
  @ApiOperation({ summary: 'Borrar las primas de un semestre (eliminar) sin egreso validado' })
  @ApiBody({ schema: { example: { year: 2026, semester: 1 } } })
  @ApiResponse({ status: 409, description: '{ error } hay egresos validados' })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.primas.eliminar(actor, cuerpo);
  }

  @Post('pendientes-egreso/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Primas registradas sin egreso validado, con el saldo tras anticipos',
  })
  pendientesEgreso(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.primas.pendientesDeEgreso(actor, cuerpo);
  }

  @Post('historial/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Primas registradas por año y semestre con su detalle (Historial)' })
  historial(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.primas.historial(actor, cuerpo);
  }

  @Post('anticipos/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Causado, anticipado y disponible por empleado en el semestre (anticiposPrima)',
  })
  anticipos(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.primas.anticipos(actor, cuerpo);
  }

  @Post('anticipos/liquidacion')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary:
      'Cuánto se puede anticipar y cómo se contabiliza, sin registrar nada (liquidarAnticipoPrima)',
  })
  @ApiBody({
    schema: { example: { fkUser: 3, fecha: '2026-03-31', valor: 300000, retencion: 0 } },
  })
  liquidarAnticipo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.primas.liquidarAnticipo(actor, cuerpo);
  }

  @Get('metodos-pago')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Cuentas bancarias abiertas de la empresa (getMetodosPago)' })
  metodosPago(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.primas.metodosPago(actor);
  }

  @Get('estadisticas')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Tarjetas de la pantalla (stats); por omisión el semestre de hoy' })
  @ApiQuery({ name: 'year', required: false })
  @ApiQuery({ name: 'semestre', required: false })
  estadisticas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('year') year?: string,
    @Query('semestre') semestre?: string,
  ) {
    return this.primas.estadisticas(actor, { year, semestre });
  }
}
