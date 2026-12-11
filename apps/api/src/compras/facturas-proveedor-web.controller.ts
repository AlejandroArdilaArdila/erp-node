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
  Put,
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
import {
  type AccionesFacturaProveedor,
  EgresosProveedorService,
  FacturasProveedorEdicionService,
  type FichaFacturaProveedorWeb,
  FacturasProveedorLineaService,
  FacturasProveedorService,
  FacturasProveedorValidacionService,
  type ResultadoValidacion,
  type TienePermisoCompras,
  AbandonoFacturaProveedorService,
  AnulacionNotaCreditoService,
  EnvioDocumentoSoporteService,
  DocumentoSoportePdfService,
  esDocumentoSoporte,
  ImportacionXmlCompraService,
} from '@erp/domain/compras';
import type { CorreoEncolado, PreparacionCorreo } from '@erp/domain/correo';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';
import { archivoDocumento } from '../comun/archivo-documento.js';

/**
 * Facturas de proveedor de la aplicación web (apps/web, ADR 0009): consulta y, en borrador, crear
 * (desde una orden de compra o sin orden), cambiar la cabecera, agregar, cambiar y quitar líneas, recalcular las
 * retenciones, eliminar y validar (con su asiento contable; permisos en el servicio). Como la orden de
 * compra: el proveedor por línea (categoría de proveedor) y la grilla de productos de la línea.
 */
@ApiTags('Web: facturas de proveedor')
@Controller('web/compras/facturas')
@UseGuards(SesionWebGuard)
@PermisoWeb('fournisseur.facture.lire')
export class FacturasProveedorWebController {
  constructor(
    private readonly facturas: FacturasProveedorService,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly validacion: FacturasProveedorValidacionService,
    private readonly porLinea: FacturasProveedorLineaService,
    private readonly egresos: EgresosProveedorService,
    private readonly anulacionNota: AnulacionNotaCreditoService,
    private readonly abandono: AbandonoFacturaProveedorService,
    private readonly sesiones: SesionWebService,
    private readonly envioSoporte: EnvioDocumentoSoporteService,
    private readonly pdfSoporte: DocumentoSoportePdfService,
    private readonly importacionXml: ImportacionXmlCompraService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCompras> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de facturas de proveedor (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['pendiente', 'parcial'] }],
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
    summary: 'Indicadores (KPI) del listado de facturas de proveedor con los filtros de la grilla',
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.facturas.resumen(actor, cuerpo, await this.tiene(actor));
  }

  @Get('columnas')
  @ApiOperation({
    summary: 'Columnas del listado además de las de siempre (y campos extra de la factura)',
  })
  async columnas(@UsuarioActual() actor: UsuarioAutenticado) {
    return (await this.facturas.columnas(actor, await this.tiene(actor))).columnas;
  }

  @Get('proveedores')
  @ApiOperation({ summary: 'Proveedores para una factura nueva (?q=, mínimo 2 letras)' })
  async proveedores(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.edicion.buscarProveedores(actor, q, await this.tiene(actor));
  }

  @Get('lineas-proveedor')
  @ApiOperation({
    summary: 'Buscar líneas (categorías de proveedor) por nombre o código rápido (?q=)',
  })
  async lineasProveedor(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.porLinea.buscarLineas(actor, q, await this.tiene(actor));
  }

  @Get('lineas-proveedor/:idLinea/proveedores')
  @ApiOperation({ summary: 'Proveedores activos de una línea' })
  async proveedoresDeLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ) {
    return this.porLinea.proveedores(actor, idLinea, await this.tiene(actor));
  }

  @Get('pago/opciones')
  @ApiOperation({
    summary:
      'Pagar con comprobante de egreso (?proveedor=): facturas pendientes del proveedor y cuentas bancarias',
  })
  async opcionesPago(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('proveedor', ParseIntPipe) proveedor: number,
  ) {
    return this.egresos.opciones(actor, proveedor, await this.tiene(actor));
  }

  @Get('pago/descuento')
  @ApiOperation({
    summary:
      'Descuento por pronto pago (?factura=&descuento=): lo que le baja a la factura (con IVA y retenciones) y lo que falta pagar para saldarla',
  })
  async descuentoPago(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('factura', ParseIntPipe) factura: number,
    @Query('descuento') descuento: string = '',
  ) {
    return this.egresos.calcularDescuento(actor, factura, descuento, await this.tiene(actor));
  }

  @Post('pago')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Pagar facturas del proveedor con un comprobante de egreso validado (asiento, banco y facturas saldadas)',
  })
  @ApiBody({
    schema: {
      example: {
        idProveedor: 139,
        facturas: [{ id: 52, valor: '7872119.78', descuento: null }],
        medios: [{ idCuenta: 5, valor: '7872119.78' }],
        fecha: '2026-12-05',
        observacion: 'Pago factura SI2610-0036',
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: '{ error } sobrepago, periodo cerrado, sin cuenta contable…',
  })
  async pagar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.egresos.registrar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('egresos/:idEgreso/anular')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Anular un comprobante de egreso de pago a proveedor: quita banco, asiento (o asiento contrario si el periodo está cerrado) y reabre las facturas',
  })
  @ApiResponse({
    status: 409,
    description:
      '{ error } ya anulado, banco conciliado, periodo cerrado, egreso con anticipos o cruces…',
  })
  async anularEgreso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idEgreso', ParseIntPipe) idEgreso: number,
  ) {
    return this.egresos.anular(actor, idEgreso, await this.tiene(actor));
  }

  @Post('xml/leer')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Leer el XML (o ZIP) de la DIAN: proveedor por NIT, duplicadas y producto de cada línea (no crea nada)',
  })
  async leerXml(
    @UsuarioActual() actor: UsuarioAutenticado,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.importacionXml.leer(actor, archivo, await this.tiene(actor));
  }

  @Post('xml/crear')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Crear el borrador desde el XML: el mismo archivo y "elecciones" (JSON: lineas[{indice, idProducto, tipo, incluir}])',
  })
  async crearDesdeXml(
    @UsuarioActual() actor: UsuarioAutenticado,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
    @Body('elecciones') elecciones: unknown,
  ) {
    return this.importacionXml.crear(actor, archivo, elecciones, await this.tiene(actor));
  }

  @Get('nueva')
  @ApiOperation({
    summary:
      'Factura sin orden (?proveedor=): fecha, condición, modo de pago y cuenta del proveedor, sus CIIU y las opciones de pago',
  })
  @ApiResponse({ status: 404, description: '{ error } el proveedor no existe o no está activo' })
  async nueva(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('proveedor', ParseIntPipe) proveedor: number,
  ) {
    return this.edicion.nueva(actor, proveedor, await this.tiene(actor));
  }

  @Post()
  @ApiOperation({
    summary: 'Crear la factura en borrador sin orden (la cabecera; las líneas se agregan después)',
  })
  @ApiBody({
    schema: {
      example: {
        idProveedor: 137,
        idLinea: 234,
        refProveedor: 'FV-1234',
        fecha: '2026-12-04',
        condicionPago: 2,
        modoPago: 4,
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } ref. del proveedor repetida' })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.edicion.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Get('nota-credito/origenes')
  @ApiOperation({
    summary:
      'Facturas del proveedor (?proveedor=) que admiten nota crédito: validadas o pagadas, las más recientes primero',
  })
  async origenesNota(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('proveedor', ParseIntPipe) proveedor: number,
  ) {
    return this.edicion.origenesNota(actor, proveedor, await this.tiene(actor));
  }

  @Post('nota-credito')
  @ApiOperation({
    summary:
      'Crear la nota crédito en borrador: de una factura (idOrigen, copiando las líneas elegidas con su cantidad) o sin origen (idProveedor, vacía)',
  })
  @ApiBody({
    schema: {
      example: {
        idOrigen: 512,
        refProveedor: 'NC-1234',
        fecha: '2026-12-06',
        lineas: [{ idLinea: 2210, cantidad: '2' }],
      },
    },
  })
  @ApiResponse({
    status: 409,
    description:
      '{ error } la factura no está validada, es documento soporte o la nota pasa lo que queda por acreditar',
  })
  async crearNotaCredito(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.edicion.crearNotaCredito(actor, cuerpo, await this.tiene(actor));
  }

  @Post(':id/abandonar')
  @ApiOperation({
    summary:
      'Abandonar la factura ("Abandonar" de integros): borra su asiento y la deja abandonada con su motivo; sin pagos, egresos ni notas crédito',
  })
  @ApiBody({ schema: { example: { motivo: 'abandon', comentario: 'Factura duplicada' } } })
  @ApiResponse({ status: 409, description: '{ error } con los motivos de integros' })
  async abandonar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.abandono.abandonar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/reabrir')
  @ApiOperation({
    summary:
      'Reabrir la factura abandonada ("Reabrir" de integros): la valida de nuevo (borra la nota de anulación en borrador)',
  })
  @ApiResponse({ status: 409, description: '{ error } con los motivos de integros' })
  async reabrir(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.validacion.reabrir(actor, id, await this.tiene(actor));
  }

  @Post(':id/anular-nota')
  @ApiOperation({
    summary:
      'Anular la nota crédito (confirm_canceled de integros): asiento contrario de hoy, pagos del ERP desvinculados, nota privada y abandonada con su motivo',
  })
  @ApiBody({ schema: { example: { motivo: 'abandon', comentario: 'Se registró dos veces' } } })
  @ApiResponse({
    status: 409,
    description:
      '{ error } tiene egresos activos, reversa una factura anulada o su mes (u hoy) está cerrado',
  })
  async anularNota(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.anulacionNota.anular(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/anular-con-nota')
  @ApiOperation({
    summary:
      'Anular la factura con nota crédito ("Anular" de integros): la nota en borrador por lo que falta devolver, vinculada como de anulación; al validarla se cruza con la factura',
  })
  @ApiResponse({
    status: 409,
    description:
      '{ error } no es una factura de compra validada, ya tiene una nota de anulación en borrador o ya está anulada por completo',
  })
  async anularConNota(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.anularConNotaCredito(actor, id, await this.tiene(actor));
  }

  @Get(':id/nota-credito')
  @ApiOperation({
    summary:
      'Formulario de la nota crédito de una factura: cabecera propuesta y, por línea, lo que queda por acreditar',
  })
  @ApiResponse({ status: 409, description: '{ error } la factura no admite nota crédito' })
  async propuestaNotaCredito(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.propuestaNotaCredito(actor, id, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ficha: líneas, egresos que la pagan, descuentos, relacionadas, órdenes de compra, DIAN y RADIAN',
  })
  @ApiResponse({ status: 404, description: '{ error } no existe o no la puede ver' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<
    FichaFacturaProveedorWeb & {
      acciones: AccionesFacturaProveedor & {
        validar: boolean;
        pagar: boolean;
        anularEgreso: boolean;
        anularNota: boolean;
        abandonar: boolean;
        reabrir: boolean;
        enviarDian: boolean;
      };
    }
  > {
    const tiene = await this.tiene(actor);
    const f = await this.facturas.ficha(actor, id, tiene);
    // Validar: borrador de factura, nota crédito, documento soporte o su nota de ajuste (estos dos
    // con una resolución DIAN vigente, que el diálogo pide).
    const validar =
      f.estado === 'borrador' &&
      (f.tipo === 'factura' ||
        f.tipo === 'nota_credito' ||
        f.tipo === 'soporte' ||
        f.tipo === 'nota_ajuste') &&
      (await this.validacion.puedeValidar(actor, tiene));
    const pagar = this.egresos.puedePagar(actor, f, tiene);
    const anularEgreso = this.egresos.puedeAnular(actor, tiene);
    // Anular la nota crédito validada o aplicada (el servidor revisa egresos y periodos).
    const anularNota =
      f.tipo === 'nota_credito' &&
      f.estado !== 'borrador' &&
      f.estado !== 'abandonada' &&
      this.anulacionNota.puedeAnular(actor, tiene);
    // Abandonar: factura de compra validada sin pagar; reabrir: la abandonada (el servidor revisa).
    const abandonar =
      f.tipo === 'factura' && f.estado === 'pendiente' && this.abandono.puede(actor, tiene);
    const reabrir =
      f.tipo === 'factura' &&
      f.estado === 'abandonada' &&
      (await this.validacion.puedeValidar(actor, tiene));
    // Enviar a la DIAN: documento soporte (o nota de ajuste) validado que la DIAN no ha aceptado.
    const enviarDian =
      esDocumentoSoporte(f.tipo) &&
      f.estado !== 'borrador' &&
      f.estado !== 'abandonada' &&
      f.soporte?.estado !== 'aceptado' &&
      (await this.validacion.puedeValidar(actor, tiene));
    return {
      ...f,
      acciones: {
        ...this.edicion.acciones(actor, f, tiene),
        enviarDian,
        validar,
        pagar,
        anularEgreso,
        anularNota,
        abandonar,
        reabrir,
      },
    };
  }

  @Get('desde-orden/:idOrden')
  @ApiOperation({
    summary:
      'Factura desde una orden de compra: cabecera propuesta y, por línea, pedido, recibido, facturado y lo que se propone (lo recibido sin facturar)',
  })
  @ApiResponse({
    status: 409,
    description: '{ error } la orden no está aprobada o ya está facturada',
  })
  async propuesta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idOrden', ParseIntPipe) idOrden: number,
  ) {
    return this.edicion.propuesta(actor, idOrden, await this.tiene(actor));
  }

  @Post('desde-orden/:idOrden')
  @ApiOperation({
    summary: 'Crear la factura en borrador desde la orden con las cantidades elegidas',
  })
  @ApiBody({
    schema: {
      example: {
        refProveedor: 'FV-1234',
        fecha: '2026-12-04',
        condicionPago: 2,
        modoPago: 4,
        lineas: [{ idLinea: 10, cantidad: '40' }],
      },
    },
  })
  @ApiResponse({
    status: 409,
    description: '{ error } ref. del proveedor repetida u orden no facturable',
  })
  async crearDesdeOrden(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idOrden', ParseIntPipe) idOrden: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.crearDesdeOrden(actor, idOrden, cuerpo, await this.tiene(actor));
  }

  @Get(':id/edicion')
  @ApiOperation({ summary: 'Cabecera editable (ids) y opciones de pago del borrador' })
  async datosEdicion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.datosEdicion(actor, id, await this.tiene(actor));
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Cambiar la cabecera del borrador: ref. del proveedor, etiqueta, fecha, vencimiento, condición y forma de pago, cuenta y notas',
  })
  @ApiResponse({ status: 409, description: '{ error } no está en borrador o ref. repetida' })
  async editarCabecera(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.editarCabecera(actor, id, cuerpo, await this.tiene(actor));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar la factura en borrador' })
  @ApiResponse({ status: 409, description: '{ error } no está en borrador' })
  async borrar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.borrar(actor, id, await this.tiene(actor));
  }

  @Get(':id/productos')
  @ApiOperation({
    summary: 'Buscar productos para una línea (?q=), con la tarifa del proveedor de la factura',
  })
  async productos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('q') q?: string,
  ) {
    return this.edicion.buscarProductos(actor, id, q, await this.tiene(actor));
  }

  @Post(':id/lineas')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Agregar una línea (producto o libre): precio sin IVA, IVA validado con la plantilla, retenciones recalculadas',
  })
  @ApiBody({
    schema: {
      example: { idProducto: 15, cantidad: '40', precio: '5256', descuento: '0', iva: '19' },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } no está en borrador o IVA / retenciones' })
  async agregarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.agregarLinea(actor, id, cuerpo, await this.tiene(actor));
  }

  @Patch(':id/lineas/:idLinea')
  @ApiOperation({ summary: 'Cambiar cantidad, precio, descuento, IVA o descripción de una línea' })
  async editarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
    @Body() cuerpo: unknown,
  ) {
    return this.edicion.editarLinea(actor, id, idLinea, cuerpo, await this.tiene(actor));
  }

  @Delete(':id/lineas/:idLinea')
  @ApiOperation({ summary: 'Quitar una línea (totales y retenciones recalculados)' })
  async quitarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ) {
    return this.edicion.quitarLinea(actor, id, idLinea, await this.tiene(actor));
  }

  @Get(':id/pedido-linea')
  @ApiOperation({
    summary:
      'Grilla de productos de la factura (como la de la orden): los de la línea, del proveedor y los ya facturados',
  })
  async pedidoLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.porLinea.productos(actor, id, await this.tiene(actor));
  }

  @Get(':id/pedido-linea/producto/:idProducto')
  @ApiOperation({ summary: 'Un producto más para la grilla (aunque el proveedor no lo tenga)' })
  async productoPedidoLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idProducto', ParseIntPipe) idProducto: number,
  ) {
    return this.porLinea.producto(actor, id, idProducto, await this.tiene(actor));
  }

  @Put(':id/pedido-linea')
  @ApiOperation({
    summary:
      'Guardar lo escrito en la grilla: cantidad (0 quita) y precio de la factura opcional, por producto',
  })
  @ApiBody({
    schema: {
      example: {
        lineas: [
          { idProducto: 5490, cantidad: '48', precioNegociado: '30000' },
          { idProducto: 5081, cantidad: '0' },
        ],
      },
    },
  })
  async guardarPedidoLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.porLinea.guardar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/retenciones')
  @HttpCode(200)
  @ApiOperation({ summary: 'Recalcular retefuente, reteIVA y reteICA del borrador' })
  async recalcularRetenciones(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.recalcularRetenciones(actor, id, await this.tiene(actor));
  }

  @Post(':id/validar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Validar el borrador: consecutivo, precios de proveedor y costos, propuestas de precio, EWM, retenciones y asiento contable',
  })
  @ApiResponse({
    status: 409,
    description: '{ error } la revisión que no pasó (IVA, tercero, flete, periodo, partida doble…)',
  })
  async validar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoValidacion> {
    return this.validacion.validar(actor, id, await this.tiene(actor), cuerpo);
  }

  @Get(':id/pdf-soporte')
  @ApiOperation({
    summary:
      'PDF del documento soporte o de su nota de ajuste (formato de integros, con CUDS y QR); en borrador dice "No validado"',
  })
  @ApiResponse({ status: 409, description: '{ error } no es un documento soporte' })
  async pdfDocumentoSoporte(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const r = await this.pdfSoporte.pdf(actor, id, await this.tiene(actor));
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/correo')
  @ApiOperation({
    summary: 'Panel «Enviar por correo» del documento soporte o de su nota de ajuste (validados)',
  })
  @ApiResponse({ status: 409, description: '{ error } borrador o no es documento soporte' })
  async prepararCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('plantilla') plantilla?: string,
  ): Promise<PreparacionCorreo> {
    const p = Number(plantilla);
    return this.pdfSoporte.prepararCorreo(
      actor,
      id,
      await this.tiene(actor),
      plantilla && Number.isInteger(p) && p > 0 ? p : null,
    );
  }

  @Post(':id/correo')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Deja el documento soporte (o la nota de ajuste) en la cola de correo con su PDF',
  })
  @ApiResponse({ status: 409, description: '{ error } borrador o no es documento soporte' })
  async enviarCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    return this.pdfSoporte.enviarCorreo(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/enviar-dian')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Documento soporte validado: enviarlo ya a la DIAN (lo rearma si nunca se armó o fue rechazado)',
  })
  @ApiResponse({
    status: 409,
    description: '{ error } ya aceptado, no es soporte, no se pudo armar…',
  })
  async enviarDian(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.envioSoporte.enviar(actor, id, await this.tiene(actor));
  }

  @Get(':id/resoluciones-soporte')
  @ApiOperation({
    summary:
      'Documento soporte: resoluciones DIAN vigentes con la ref que daría cada una (selector del diálogo de validar)',
  })
  async resolucionesSoporte(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.validacion.resolucionesSoporte(actor, id, await this.tiene(actor));
  }

  @Get(':id/movimientos-contables')
  @ApiOperation({ summary: 'Asiento registrado de la factura en el libro contable' })
  async movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.movimientos(actor, id, await this.tiene(actor));
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la factura (documents/fournisseur/facture/…)' })
  async listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.listarDocumentos(actor, id, await this.tiene(actor));
  }

  @Post(':id/documentos')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir un documento (campo "archivo"; fournisseur.facture.creer)' })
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
  @ApiOperation({ summary: 'Eliminar un documento (fournisseur.facture.creer)' })
  async eliminarDocumento(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('nombre') nombre: string,
  ) {
    return this.facturas.eliminarDocumento(actor, id, nombre, await this.tiene(actor));
  }

  @Get(':id/dian/envios')
  @ApiOperation({ summary: 'Envíos del documento soporte a la DIAN con la respuesta leída' })
  async enviosDian(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.facturas.enviosDian(actor, id, await this.tiene(actor));
  }

  @Get(':id/dian/envios/:envio')
  @ApiOperation({ summary: 'Un envío con la respuesta completa de la DIAN' })
  @ApiResponse({ status: 404, description: '{ error: "El envío no existe." }' })
  async envioDian(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('envio', ParseIntPipe) envio: number,
  ) {
    return this.facturas.envioDian(actor, id, envio, await this.tiene(actor));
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
    return archivoDocumento(
      await this.facturas.abrirDocumento(actor, id, nombre, await this.tiene(actor)),
      ver,
    );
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
}
