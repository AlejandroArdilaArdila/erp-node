import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';
import {
  CobroNominaViaticoService,
  GastosViaticoService,
  LegalizacionViaticoService,
  PagosViaticoService,
  SolicitudesViaticoService,
  type TienePermisoViatico,
  ViaticosService,
} from '@erp/domain/viaticos';
import { archivoDocumento } from '../comun/archivo-documento.js';

/**
 * Gastos y viáticos de la aplicación web (reemplaza custom/gastosviaticos: viaticos_list.php y
 * detalle_viatico.php, consulta). Permiso del módulo «Entrar al módulo y ver el listado»; la ficha
 * exige además «Abrir la ficha de un viático». Sin «Ver los viáticos de todos», solo los propios.
 */
@ApiTags('Web: gastos y viáticos')
@Controller('web/viaticos')
@UseGuards(SesionWebGuard)
@PermisoWeb('gastosviaticos.solicitudes.show_list_viaticos')
export class ViaticosWebController {
  constructor(
    private readonly viaticos: ViaticosService,
    private readonly solicitudes: SolicitudesViaticoService,
    private readonly gastos: GastosViaticoService,
    private readonly pagos: PagosViaticoService,
    private readonly legalizacion: LegalizacionViaticoService,
    private readonly cobro: CobroNominaViaticoService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoViatico> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de viáticos (grilla del servidor)' })
  @ApiBody({ schema: { example: { desde: 0, cantidad: 50, filtros: [], orden: [] } } })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.viaticos.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('consulta/resumen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Indicadores (KPI) del listado de viáticos con los filtros de la grilla',
  })
  async resumenFiltrado(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.viaticos.resumen(actor, await this.tiene(actor), cuerpo);
  }

  @Get('resumen')
  @ApiOperation({
    summary: 'Tarjetas: por aprobar, sin legalizar, saldo abierto, vencidos y legalizado del año',
  })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.viaticos.resumen(actor, await this.tiene(actor));
  }

  @Get('opciones')
  @ApiOperation({ summary: 'Solicitantes que se pueden elegir y permisos de aprobar y anular' })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.solicitudes.opciones(actor, await this.tiene(actor));
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Crear la solicitud (borrador, solicitado o, con «Aprobar», aprobado)' })
  @ApiBody({
    schema: {
      example: {
        idSolicitante: 7,
        montoSolicitado: '500000',
        descripcion: 'Viaje a Medellín',
        fechaSolicitud: '2026-12-10',
        estado: 1,
      },
    },
  })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.solicitudes.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Editar la solicitud y cambiar su estado: solicitar, aprobar (monto y fecha) o anular. Solo cambia lo que se envía',
  })
  @ApiBody({
    schema: { example: { estado: 2, montoAprobado: '450000', fechaAprobacion: '2026-12-10' } },
  })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.solicitudes.editar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar un viático en borrador, solicitado o aprobado' })
  async eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.solicitudes.eliminar(actor, id, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ficha: totales, gastos, documentos contables, asiento, revisión para legalizar, historial y cobro por nómina',
  })
  @ApiResponse({ status: 404, description: 'No existe o es de otra entidad' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.viaticos.ficha(actor, id, await this.tiene(actor));
  }

  // ── Gastos (solo con el viático desembolsado) ──────────────────────────────────────────

  @Get('gastos/opciones')
  @ApiOperation({ summary: 'Si se pide centro de costos, usuarios responsables y grupos con base' })
  async opcionesGasto(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.gastos.opciones(actor, await this.tiene(actor));
  }

  @Get('gastos/cuentas')
  @ApiOperation({
    summary: 'Cuentas contables activas de movimiento (máximo 30), con grupo y tarifa',
  })
  cuentasGasto(@Query('q') q?: string) {
    return this.gastos.cuentas(q);
  }

  @Get('gastos/centros')
  @ApiOperation({ summary: 'Centros de costos (permiso «Elegir el centro de costo»)' })
  async centrosGasto(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.gastos.centros(actor, await this.tiene(actor), q);
  }

  @Get('gastos/terceros')
  @ApiOperation({ summary: 'Terceros para el responsable del gasto (máximo 30)' })
  tercerosGasto(@Query('q') q?: string) {
    return this.gastos.terceros(q);
  }

  @Post(':id/gastos')
  @HttpCode(201)
  @ApiOperation({ summary: 'Registrar un gasto (permiso «Registrar gastos»)' })
  @ApiBody({
    schema: {
      example: {
        concepto: 'Almuerzo con el cliente',
        fecha: '2026-12-10',
        valor: '45000',
        cuenta: '51959501',
        tipoResponsable: 2,
        idResponsable: 15,
        sinSoporte: false,
      },
    },
  })
  @ApiResponse({ status: 409, description: 'El viático no está desembolsado' })
  async crearGasto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.gastos.crear(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id/gastos/:idGasto')
  @ApiOperation({ summary: 'Gasto para editarlo' })
  async gasto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGasto', ParseIntPipe) idGasto: number,
  ) {
    return this.gastos.gasto(actor, id, idGasto, await this.tiene(actor));
  }

  @Patch(':id/gastos/:idGasto')
  @ApiOperation({ summary: 'Editar un gasto (mismos campos que al registrarlo)' })
  async editarGasto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGasto', ParseIntPipe) idGasto: number,
    @Body() cuerpo: unknown,
  ) {
    return this.gastos.editar(actor, id, idGasto, cuerpo, await this.tiene(actor));
  }

  @Delete(':id/gastos/:idGasto')
  @ApiOperation({ summary: 'Eliminar un gasto y sus soportes' })
  async eliminarGasto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGasto', ParseIntPipe) idGasto: number,
  ) {
    return this.gastos.eliminar(actor, id, idGasto, await this.tiene(actor));
  }

  @Get(':id/gastos/:idGasto/documentos')
  @ApiOperation({ summary: 'Soportes del gasto (permiso «Ver los soportes de los gastos»)' })
  async soportes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGasto', ParseIntPipe) idGasto: number,
  ) {
    return this.gastos.soportes(actor, id, idGasto, await this.tiene(actor));
  }

  @Post(':id/gastos/:idGasto/documentos')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Agregar un soporte (campo "archivo": pdf, jpg, jpeg o png)' })
  async subirSoporte(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGasto', ParseIntPipe) idGasto: number,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.gastos.subirSoporte(actor, id, idGasto, archivo, await this.tiene(actor));
  }

  @Get(':id/gastos/:idGasto/documentos/:nombre')
  @ApiOperation({ summary: 'Descargar un soporte (?ver=1: vista previa)' })
  async descargarSoporte(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGasto', ParseIntPipe) idGasto: number,
    @Param('nombre') nombre: string,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(
      await this.gastos.abrirSoporte(actor, id, idGasto, nombre, await this.tiene(actor)),
      ver,
    );
  }

  @Delete(':id/gastos/:idGasto/documentos/:nombre')
  @ApiOperation({ summary: 'Quitar un soporte del gasto' })
  async eliminarSoporte(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idGasto', ParseIntPipe) idGasto: number,
    @Param('nombre') nombre: string,
  ) {
    return this.gastos.eliminarSoporte(actor, id, idGasto, nombre, await this.tiene(actor));
  }

  @Get('pagos/bancos')
  @ApiOperation({
    summary: 'Bancos abiertos con cuenta contable para desembolsar o pagar el exceso',
  })
  async bancos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.pagos.bancos(actor, await this.tiene(actor));
  }

  @Post(':id/desembolsar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Desembolsa el viático aprobado: genera y valida el egreso y lo deja en Desembolsado (exige «Desembolsar»)',
  })
  @ApiBody({
    schema: { example: { fecha: '2026-12-10', medios: [{ idCuenta: 1, valor: '300000' }] } },
  })
  @ApiResponse({ status: 409, description: 'No está aprobado, ya tiene egreso o falta configurar' })
  async desembolsar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.pagos.desembolsar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/anular-desembolso')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Anula el egreso del desembolso y el viático vuelve a Aprobado (exige «Anular desembolso»)',
  })
  async anularDesembolso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pagos.anularDesembolso(actor, id, await this.tiene(actor));
  }

  @Post(':id/pagar-exceso')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Paga al empleado lo que gastó de más con un egreso validado (viático legalizado)',
  })
  @ApiBody({
    schema: { example: { fecha: '2026-12-10', medios: [{ idCuenta: 1, valor: '50000' }] } },
  })
  async pagarExceso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.pagos.pagarExceso(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/anular-exceso')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Anula el egreso del exceso; la deuda con el empleado vuelve a quedar pendiente',
  })
  async anularExceso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pagos.anularExceso(actor, id, await this.tiene(actor));
  }
  @Post(':id/reintegro')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Recibo de caja validado por el saldo que el empleado devuelve (viático legalizado)',
  })
  @ApiBody({
    schema: {
      example: { fecha: '2026-12-10', medios: [{ idCuenta: 1, valor: '30000' }] },
    },
  })
  async reintegro(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.pagos.reintegro(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/anular-reintegro')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Anula el recibo de reintegro; el saldo vuelve a quedar pendiente',
  })
  async anularReintegro(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.pagos.anularReintegro(actor, id, await this.tiene(actor));
  }

  @Post(':id/legalizar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Legaliza el viático desembolsado con una nota contable validada (gastos, anticipo y la diferencia con el empleado)',
  })
  @ApiResponse({ status: 409, description: '{ error: "No se puede legalizar: …" }' })
  async legalizar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.legalizacion.legalizar(actor, id, await this.tiene(actor));
  }

  @Post(':id/revertir-legalizacion')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Anula la nota de legalización y devuelve el viático a Desembolsado',
  })
  async revertirLegalizacion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.legalizacion.revertir(actor, id, await this.tiene(actor));
  }

  @Post(':id/cobrar-nomina')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Programa el cobro del saldo del viático legalizado por nómina, en cuotas (con autorización del empleado)',
  })
  @ApiBody({ schema: { example: { desde: '2026-12-01', cuotas: 2, autorizado: true } } })
  async cobrarNomina(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cobro.cobrar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/anular-cobro-nomina')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Anula el cobro por nómina si ninguna nómina validada lo descontó',
  })
  async anularCobroNomina(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.cobro.anular(actor, id, await this.tiene(actor));
  }
}
