import { AccesoFacturaGuard } from './acceso-factura.guard.js';
import { archivoDocumento } from '../comun/archivo-documento.js';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Delete,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type CatalogosCostos,
  type EnvioDianFactura,
  CostosFacturaWebService,
  type CostosUtilidadFactura,
  FacturaContableWebService,
  FacturasCorreoService,
  FacturasWebService,
  type MovimientosFactura,
  type NotaCreditoWebRegistrada,
  NotasCreditoWebService,
  type OpcionesNotaCreditoWeb,
  type PagoRegistrado,
  PagosFacturasService,
  type FichaFacturaWeb,
  type TienePermisoFactura,
} from '@erp/domain/facturacion';
import type { CorreoEncolado, PreparacionCorreo } from '@erp/domain/correo';

/** Facturas de venta de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: facturas de venta')
@Controller('web/facturas')
@UseGuards(SesionWebGuard, AccesoFacturaGuard)
@PermisoWeb('facture.lire')
export class FacturasWebController {
  constructor(
    private readonly facturas: FacturasWebService,
    private readonly pagos: PagosFacturasService,
    private readonly contable: FacturaContableWebService,
    private readonly costosEdicion: CostosFacturaWebService,
    private readonly notas: NotasCreditoWebService,
    private readonly sesiones: SesionWebService,
    private readonly correo: FacturasCorreoService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoFactura> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de facturas de venta (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [{ campo: 'estadoDian', operador: 'igual', valores: ['rechazada'] }],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.facturas.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('consulta/resumen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Indicadores (KPI) del listado de facturas de venta con los filtros de la grilla',
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.facturas.resumen(actor, cuerpo, await this.tiene(actor));
  }

  @Get('columnas')
  @ApiOperation({
    summary:
      'Columnas del listado además de las de siempre: las demás del ERP clásico y los campos extra de la factura',
  })
  async columnas(@UsuarioActual() actor: UsuarioAutenticado) {
    return (await this.facturas.columnas(actor, await this.tiene(actor))).columnas;
  }

  @Get('pagos/opciones')
  @ApiOperation({
    summary: 'Para registrar un pago: facturas pendientes del cliente, cuentas y modos de pago',
  })
  opcionesPago(@UsuarioActual() actor: UsuarioAutenticado, @Query('tercero') tercero?: string) {
    return this.pagos.opciones(actor, Number(tercero) || 0);
  }

  @Post('pagos')
  @ApiOperation({
    summary:
      'Registrar el pago de facturas con su recibo de caja y asiento (facture.paiement; como integros)',
  })
  @ApiBody({
    schema: {
      example: {
        facturas: [{ id: 3641, valor: '10450' }],
        idCuenta: 12,
        modo: 'LIQ',
        fecha: '2026-12-01',
        numero: '',
        nota: 'Abono',
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: '{ error } contabilidad no habilitada, valor mayor que lo pendiente…',
  })
  async registrarPago(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<PagoRegistrado> {
    const tiene = await this.tiene(actor);
    return this.pagos.registrar(actor, cuerpo, tiene('facture.paiement'));
  }

  // ── Tipos de costo (antes de ':id' para que "costos" no se lea como id) ──

  @Get('costos/tipos')
  @ApiOperation({ summary: 'Tipos de costo y permisos (integros.costosfactura.tipos_*)' })
  async tiposCosto(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.costosEdicion.tipos(actor, await this.tiene(actor));
  }

  @Post('costos/tipos')
  @ApiOperation({ summary: 'Crear tipo de costo' })
  @ApiBody({ schema: { example: { nombre: 'Envío', porHoras: false, posicion: 10 } } })
  async crearTipoCosto(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.costosEdicion.crearTipo(actor, cuerpo, await this.tiene(actor));
  }

  @Put('costos/tipos/:idTipo')
  @ApiOperation({ summary: 'Editar tipo de costo' })
  async editarTipoCosto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTipo', ParseIntPipe) idTipo: number,
    @Body() cuerpo: unknown,
  ) {
    return this.costosEdicion.editarTipo(actor, idTipo, cuerpo, await this.tiene(actor));
  }

  @Post('costos/tipos/:idTipo/:accion')
  @HttpCode(200)
  @ApiOperation({ summary: 'Activar o desactivar tipo de costo (accion: activar | desactivar)' })
  async estadoTipoCosto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTipo', ParseIntPipe) idTipo: number,
    @Param('accion') accion: string,
  ) {
    return this.costosEdicion.estadoTipo(
      actor,
      idTipo,
      accion === 'activar',
      await this.tiene(actor),
    );
  }

  @Delete('costos/tipos/:idTipo')
  @ApiOperation({ summary: 'Eliminar tipo de costo (409 si ya se usó)' })
  async eliminarTipoCosto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idTipo', ParseIntPipe) idTipo: number,
  ) {
    return this.costosEdicion.eliminarTipo(actor, idTipo, await this.tiene(actor));
  }

  // ── Costos de la factura ──

  @Get(':id/costos/catalogos')
  @ApiOperation({ summary: 'Catálogos para registrar costos: tipos, empleados, centros, líneas' })
  async catalogosCostos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<CatalogosCostos> {
    return this.costosEdicion.catalogos(actor, id, await this.tiene(actor));
  }

  @Post(':id/costos/calcular-horas')
  @HttpCode(200)
  @ApiOperation({ summary: 'Vista previa del costo de horas (salario / HORAS_MES × recargo)' })
  async calcularHoras(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.costosEdicion.calcularHoras(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/costos')
  @ApiOperation({ summary: 'Agregar un costo vinculado (integros.costosfactura.write)' })
  async crearCosto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.costosEdicion.guardar(actor, id, null, cuerpo, await this.tiene(actor));
  }

  @Put(':id/costos/:idCosto')
  @ApiOperation({ summary: 'Editar un costo vinculado' })
  async editarCosto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idCosto', ParseIntPipe) idCosto: number,
    @Body() cuerpo: unknown,
  ) {
    return this.costosEdicion.guardar(actor, id, idCosto, cuerpo, await this.tiene(actor));
  }

  @Delete(':id/costos/:idCosto')
  @ApiOperation({ summary: 'Eliminar un costo vinculado' })
  async eliminarCosto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idCosto', ParseIntPipe) idCosto: number,
  ) {
    await this.costosEdicion.eliminar(actor, id, idCosto, await this.tiene(actor));
    return { ok: true };
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de la factura: líneas, pagos, notas crédito y estado DIAN' })
  @ApiResponse({ status: 404, description: '{ error: "La factura no existe." }' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaFacturaWeb> {
    return this.facturas.ficha(actor, id, await this.tiene(actor));
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'PDF de la factura validada' })
  @ApiResponse({ status: 409, description: '{ error } factura en borrador' })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const r = await this.facturas.pdf(actor, id);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/zip')
  @ApiOperation({ summary: 'ZIP del documento electrónico (lo entrega el facturador)' })
  @ApiResponse({ status: 409, description: '{ error } borrador o facturador sin configurar' })
  @ApiResponse({ status: 502, description: '{ error } el facturador no entregó el ZIP' })
  async zip(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const r = await this.facturas.zip(actor, id);
    return new StreamableFile(r.contenido, {
      type: 'application/zip',
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/correo')
  @ApiOperation({
    summary: 'Panel «Enviar por correo»: destinatario, plantilla compuesta, adjuntos e historial',
  })
  @ApiResponse({ status: 409, description: '{ error } factura en borrador' })
  prepararCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('plantilla') plantilla?: string,
  ): Promise<PreparacionCorreo> {
    const p = Number(plantilla);
    return this.correo.preparar(actor, id, plantilla && Number.isInteger(p) && p > 0 ? p : null);
  }

  @Post(':id/correo')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Deja la factura en la cola de correo con el PDF y/o el ZIP de la DIAN',
  })
  @ApiBody({
    schema: {
      example: {
        para: ['cliente@ejemplo.com'],
        cc: [],
        cco: [],
        asunto: 'Factura FE-1001',
        html: '<p>Hola…</p>',
        adjuntos: ['pdf', 'zip'],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } destinatario, asunto o cuenta' })
  @ApiResponse({ status: 502, description: '{ error } el facturador no entregó el ZIP' })
  enviarCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    return this.correo.enviar(actor, id, cuerpo);
  }

  @Get(':id/dian/envios')
  @ApiOperation({ summary: 'Envíos de la factura a la DIAN con la respuesta leída' })
  enviosDian(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<EnvioDianFactura[]> {
    return this.facturas.enviosDian(actor, id);
  }

  @Get(':id/dian/envios/:envio')
  @ApiOperation({ summary: 'Un envío con la respuesta completa de la DIAN' })
  @ApiResponse({ status: 404, description: '{ error: "El envío no existe." }' })
  envioDian(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('envio', ParseIntPipe) envio: number,
  ) {
    return this.facturas.envioDian(actor, id, envio);
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la factura (documents/facture/<ref>)' })
  async listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.listarDocumentos(actor, id, await this.tiene(actor));
  }

  @Post(':id/documentos')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir un documento (campo "archivo"; facture.creer)' })
  @ApiResponse({ status: 409, description: '{ error: "Ya existe un documento …" }' })
  @ApiResponse({ status: 413, description: 'Archivo demasiado grande' })
  async subirDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.facturas.subirDocumento(actor, id, archivo, await this.tiene(actor));
  }

  @Delete(':id/documentos/:nombre')
  @ApiOperation({ summary: 'Eliminar un documento (facture.creer)' })
  async eliminarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
  ) {
    return this.facturas.eliminarDocumento(actor, id, nombre, await this.tiene(actor));
  }

  @Get(':id/documentos/:nombre')
  @ApiOperation({
    summary: 'Descargar un documento (?ver=1: vista previa de imágenes, PDF y texto)',
  })
  async descargarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.facturas.abrirDocumento(actor, id, nombre), ver);
  }

  @Get(':id/eventos')
  @ApiOperation({ summary: 'Eventos de la agenda de la factura' })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ) {
    return this.facturas.eventos(actor, id, consulta, await this.tiene(actor));
  }

  @Get(':id/nota-credito')
  @ApiOperation({
    summary: 'Para la nota crédito de la factura: líneas con lo ya devuelto, bodegas y saldo',
  })
  opcionesNotaCredito(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<OpcionesNotaCreditoWeb> {
    return this.notas.opciones(actor, id);
  }

  @Post(':id/nota-credito')
  @ApiOperation({
    summary:
      'Crear y validar una nota crédito de la factura (facture.creer; asiento, cruce y JSON DIAN como integros)',
  })
  @ApiBody({
    schema: {
      example: { lineas: [{ idLinea: 9123, cantidad: '1' }], bodega: 1, motivo: 'Devolución' },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } factura con retenciones, cantidad mayor…' })
  async crearNotaCredito(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<NotaCreditoWebRegistrada> {
    const tiene = await this.tiene(actor);
    return this.notas.crear(actor, id, cuerpo, tiene('facture.creer'));
  }

  @Get(':id/movimientos-contables')
  @ApiOperation({
    summary:
      'Movimientos contables: el asiento registrado o, sin contabilizar, la vista previa del asiento',
  })
  movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<MovimientosFactura> {
    return this.contable.movimientos(actor, id);
  }

  @Get(':id/costos')
  @ApiOperation({ summary: 'Costos vinculados y utilidad (integros.costosfactura.read)' })
  async costos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<CostosUtilidadFactura> {
    return this.contable.costos(actor, id, await this.tiene(actor));
  }
}
