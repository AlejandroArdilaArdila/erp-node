import {
  Body,
  Controller,
  Delete,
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
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type ArchivoNomina,
  ContabilizarNominaService,
  CorreoNominaService,
  EgresosNominaService,
  DocumentosNominaService,
  NominasConsultasService,
  NominasService,
  SepararCentroCostoService,
} from '@erp/domain/nomina';

/** Permisos del liquidador (modNomina: liquidador read/write/delete/deletePayroll). */
const LEER = 'nomina.liquidador.read';
const ESCRIBIR = 'nomina.liquidador.write';
const BORRAR = 'nomina.liquidador.delete';
const BORRAR_NOMINA = 'nomina.liquidador.deletePayroll';

const GRILLA = {
  desde: 0,
  cantidad: 50,
  orden: { campo: 'tms', descendente: true },
  filtros: [],
};

/**
 * Liquidaciones de nómina en la aplicación web (reemplaza payroll, draft, listNominas,
 * totalNomina, detalleNomina, delete-payroll, delete-nomina-user, delete-liquidation-user,
 * liquidacion-historial, liquidacion-historial-campos, liquidacion-auditoria, nomina-stats y
 * logingActions de custom/nomina/class/api_nomina.class.php). El PHP no pedía permisos.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/nominas')
@UseGuards(SesionWebGuard)
export class NominaLiquidacionWebController {
  constructor(
    private readonly nominas: NominasService,
    private readonly consultas: NominasConsultasService,
    private readonly documentos: DocumentosNominaService,
    private readonly correo: CorreoNominaService,
    private readonly contabilizar: ContabilizarNominaService,
    private readonly separacion: SepararCentroCostoService,
    private readonly egresosNomina: EgresosNominaService,
  ) {}

  private static archivo(a: ArchivoNomina): StreamableFile {
    return new StreamableFile(a.contenido, {
      type: a.tipo,
      disposition: `attachment; filename="${a.nombre}"`,
    });
  }

  @Get(':id/excel')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Excel con el detalle de la liquidación (exportXlsx)' })
  @ApiResponse({ status: 404, description: '{ error } la liquidación no existe' })
  async excel(@Param('id', ParseIntPipe) id: number) {
    return NominaLiquidacionWebController.archivo(await this.documentos.excel(id));
  }

  @Get(':id/pdf')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'PDF resumen de la liquidación (exportPdf)' })
  async pdf(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return NominaLiquidacionWebController.archivo(await this.documentos.pdf(id, actor.login));
  }

  @Get(':id/desprendibles')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'ZIP con el desprendible de pago de cada empleado (exportDesprendibles)',
  })
  async desprendibles(@Param('id', ParseIntPipe) id: number) {
    return NominaLiquidacionWebController.archivo(await this.documentos.desprendiblesZip(id));
  }

  @Get(':id/desprendibles/correo')
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Formulario para enviar los desprendibles por correo (desprendibles-correo-datos): remitentes, plantillas, variables y empleados con su correo',
  })
  @ApiQuery({ name: 'fkUser', required: false, description: 'Solo ese empleado' })
  correoDatos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('fkUser') fkUser?: string,
  ) {
    return this.correo.datos(actor, id, Number(fkUser) || 0);
  }

  @Post(':id/desprendibles/correo')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Enviar el desprendible de UN empleado por correo (desprendible-correo-enviar); el envío masivo lo llama una vez por empleado',
  })
  @ApiBody({
    schema: {
      example: {
        fk_user: 3,
        fromtype: 'company',
        subject: 'Desprendible __NOMINA_REF__',
        message: '<p>…</p>',
      },
    },
  })
  correoEnviar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.correo.enviar(actor, id, cuerpo);
  }

  @Post(':id/validar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Validar y contabilizar la liquidación (generatePayrollAccountingEntries): asiento doc_type nomina, estado 2 e historial; con simular hace lo mismo y lo deshace, y devuelve el resumen del asiento',
  })
  @ApiBody({ schema: { example: { simular: true } } })
  validar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    const simular =
      typeof cuerpo === 'object' &&
      cuerpo !== null &&
      (cuerpo as { simular?: unknown }).simular === true;
    return this.contabilizar.validar(actor, id, simular);
  }

  @Get(':id/separar-cc')
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Vista previa de separar la liquidación por centro de costo padre (separar-cc-previa): grupos y errores, sin cambiar nada',
  })
  separarPrevia(@Param('id', ParseIntPipe) id: number) {
    return this.separacion.previa(id);
  }

  @Post(':id/separar-cc')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Separar la liquidación "Todos" sin validar en una por centro de costo padre (separar-cc): mueve las filas sin recalcularlas',
  })
  separar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.separacion.separar(actor, id);
  }

  @Get('egresos/bancos')
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Cuentas bancarias abiertas de donde sale el pago de la nómina' })
  bancosEgreso(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.egresosNomina.bancos(actor);
  }

  @Post('egresos')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Egreso de nómina de UN empleado (registrarEgresoNomina): egreso libre validado contra salarios por pagar; status 0 = bien, como el PHP',
  })
  @ApiBody({
    schema: {
      example: {
        idFila: 588,
        fecha: '2026-02-28',
        metodosPago: [{ idCuenta: 2, valor: '1004500' }],
      },
    },
  })
  pagarEmpleado(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.egresosNomina.pagar(actor, cuerpo);
  }

  @Post(':id/egresos/anular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary: 'Anular los egresos vigentes de la liquidación (anularEgresosNomina)',
  })
  anularEgresos(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.egresosNomina.anular(actor, id);
  }

  @Post(':id/revertir')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Revertir la contabilización (revertirContabilidadNomina): borra el asiento y la liquidación vuelve a Activa; no si tiene egresos o pagos a entidades del mes',
  })
  revertir(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.contabilizar.revertir(actor, id);
  }

  @Get(':id/empleados/:idFila/desprendible')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Desprendible de pago de un empleado de la liquidación (getPdfPayroll)',
  })
  async desprendible(
    @Param('id', ParseIntPipe) id: number,
    @Param('idFila', ParseIntPipe) idFila: number,
  ) {
    return NominaLiquidacionWebController.archivo(await this.documentos.desprendible(id, idFila));
  }

  @Post()
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary:
      'Guardar la nómina del período (payroll): una fila por empleado, totales, ARL e historial',
  })
  @ApiBody({
    schema: {
      example: {
        starttimepayroll: '01/12/2026',
        endtimepay: '15/12/2026',
        paytime: '2026-12-15',
        centroCosto: 0,
        status: 1,
        idLiquidacion: 0,
        aPayroll: [
          {
            rowid: 3,
            nombre: 'Ana Pérez',
            username: 'ana',
            salary: 1750905,
            totalDevengado: 875453,
            salarioDevengado: 875453,
            auxTransporte: 0,
            salud: 35018,
            pension: 35018,
            pagoNeto: 805417,
            diasTrabajados: 15,
            deduccionesRecurrentes: 0,
            bonosRecurrentes: 0,
          },
        ],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } período, fecha o valores inválidos' })
  @ApiResponse({ status: 409, description: '{ error } el período ya tiene la nómina validada' })
  guardar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.nominas.guardar(actor, cuerpo);
  }

  @Post('borradores')
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Guardar la pantalla del liquidador como borrador (draft)' })
  @ApiBody({
    schema: {
      example: { starttimepayroll: '01/12/2026', endtimepay: '15/12/2026', dataJson: [] },
    },
  })
  borrador(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.nominas.borrador(actor, cuerpo);
  }

  @Post('consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Liquidaciones del año y mes, paginadas (listNominas)' })
  @ApiBody({ schema: { example: { year: 2026, month: 12, ...GRILLA, orden: null } } })
  liquidaciones(@Body() cuerpo: unknown) {
    return this.consultas.liquidaciones(cuerpo);
  }

  @Get('estadisticas')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Tarjetas del listado: liquidaciones del año por estado (nomina-stats)',
  })
  @ApiQuery({ name: 'year', required: false, example: 2026 })
  estadisticas(@Query('year') year?: string) {
    const anio = Number(year);
    return this.consultas.estadisticas(
      Number.isInteger(anio) && anio > 0 ? anio : new Date().getFullYear(),
    );
  }

  @Post('historial/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Historial de las liquidaciones (liquidacion-historial)' })
  @ApiBody({ schema: { example: GRILLA } })
  historial(@Body() cuerpo: unknown) {
    return this.consultas.historial(cuerpo);
  }

  @Post('historial/campos/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Cambios campo a campo de una liquidación o fila del historial (historial-campos)',
  })
  @ApiBody({ schema: { example: { fk_liquidacion: 12, fk_historial: 40, ...GRILLA } } })
  historialCampos(@Body() cuerpo: unknown) {
    return this.consultas.historialCampos(cuerpo);
  }

  @Post('auditoria')
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({
    summary: 'Registrar en el historial lo hecho en pantalla sin guardar (liquidacion-auditoria)',
  })
  @ApiBody({
    schema: {
      example: {
        accion: 'pantalla',
        fk_liquidacion: 12,
        inicioPeriodo: '01/12/2026',
        finPeriodo: '15/12/2026',
        empleados: [
          { fk_user: 3, nombre: 'Ana', cambios: [{ campo: 'Días', antes: 15, despues: 14 }] },
        ],
      },
    },
  })
  auditoria(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.nominas.auditoria(actor, cuerpo);
  }

  @Post('log/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Log de acciones de los usuarios (logingActions)' })
  @ApiBody({ schema: { example: GRILLA } })
  logs(@Body() cuerpo: unknown) {
    return this.consultas.logs(cuerpo);
  }

  @Delete('empleados/:idFila')
  @PermisoWeb(BORRAR)
  @ApiOperation({
    summary: 'Borrar la fila de un empleado con todos sus detalles (delete-nomina-user)',
  })
  @ApiResponse({ status: 409, description: '{ error } la nómina está validada' })
  eliminarFila(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idFila', ParseIntPipe) idFila: number,
  ) {
    return this.nominas.eliminarFilaEmpleado(actor, idFila);
  }

  @Post('empleados/:idFila/eliminar')
  @HttpCode(200)
  @PermisoWeb(BORRAR_NOMINA)
  @ApiOperation({
    summary:
      'Eliminar la nómina de un empleado dentro de su liquidación (status 3, delete-payroll)',
  })
  @ApiResponse({ status: 409, description: '{ error } la nómina está validada' })
  eliminarNominaEmpleado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idFila', ParseIntPipe) idFila: number,
  ) {
    return this.nominas.eliminarNominaEmpleado(actor, idFila);
  }

  @Get(':id')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Totales de una liquidación (totalNomina)' })
  total(@Param('id', ParseIntPipe) id: number) {
    return this.consultas.total(id);
  }

  @Post(':id/empleados/consulta')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Empleados de una liquidación con sus totales (detalleNomina)' })
  @ApiBody({ schema: { example: { soloSinEgreso: false, desde: 0, cantidad: 100, filtros: [] } } })
  detalle(@Param('id', ParseIntPipe) id: number, @Body() cuerpo: unknown) {
    const c = cuerpo !== null && typeof cuerpo === 'object' ? cuerpo : {};
    return this.consultas.detalle({ ...c, idNomina: id });
  }

  @Delete(':id')
  @PermisoWeb(BORRAR)
  @ApiOperation({
    summary: 'Eliminar la liquidación completa con sus empleados (delete-liquidation-user)',
  })
  @ApiResponse({ status: 409, description: '{ error } la liquidación está validada' })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.nominas.eliminarLiquidacion(actor, id);
  }
}
