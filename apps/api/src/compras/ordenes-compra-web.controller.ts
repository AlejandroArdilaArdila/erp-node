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
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type AccionesOrden,
  type AccionesRecepcionOrden,
  FacturasProveedorEdicionService,
  type FichaOrdenCompraWeb,
  OrdenesCompraCorreoService,
  OrdenesCompraEdicionService,
  OrdenesCompraLineaService,
  OrdenesCompraPdfService,
  OrdenesCompraRecepcionService,
  OrdenesCompraService,
  type ResultadoOrden,
  type ResultadoRecepcion,
  type TienePermisoCompras,
} from '@erp/domain/compras';
import type { CorreoEncolado, PreparacionCorreo } from '@erp/domain/correo';
import { archivoDocumento } from '../comun/archivo-documento.js';

/**
 * Órdenes de compra de la aplicación web (apps/web, ADR 0009): consulta; crear, editar,
 * validar, aprobar, rechazar, devolver a borrador y borrar; pedir, cancelar, reabrir, recibir y
 * clasificar recibida o facturada (los permisos de cada acción los revisa el servicio).
 */
@ApiTags('Web: órdenes de compra')
@Controller('web/compras/ordenes')
@UseGuards(SesionWebGuard)
@PermisoWeb('fournisseur.commande.lire')
export class OrdenesCompraWebController {
  constructor(
    private readonly ordenes: OrdenesCompraService,
    private readonly edicion: OrdenesCompraEdicionService,
    private readonly recepcion: OrdenesCompraRecepcionService,
    private readonly porLinea: OrdenesCompraLineaService,
    private readonly pdfs: OrdenesCompraPdfService,
    private readonly correo: OrdenesCompraCorreoService,
    private readonly facturas: FacturasProveedorEdicionService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCompras> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de órdenes de compra (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: { campo: 'fecha', descendente: true },
        filtros: [
          {
            campo: 'estado',
            operador: 'igual',
            valores: ['aprobada', 'pedida', 'recibida_parcial'],
          },
        ],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ordenes.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('consulta/resumen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Indicadores (KPI) del listado de órdenes de compra con los filtros de la grilla',
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.ordenes.resumen(actor, cuerpo, await this.tiene(actor));
  }

  @Get('columnas')
  @ApiOperation({
    summary: 'Columnas del listado además de las de siempre',
  })
  async columnas(@UsuarioActual() actor: UsuarioAutenticado) {
    return (await this.ordenes.columnas(actor, await this.tiene(actor))).columnas;
  }

  @Get('opciones')
  @ApiOperation({ summary: 'Condiciones y modos de pago y almacenes para una orden nueva' })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.edicion.opciones(actor, await this.tiene(actor));
  }

  @Get('metodos-pedido')
  @ApiOperation({ summary: 'Métodos de pedido activos (correo, teléfono…) y si es obligatorio' })
  async metodosPedido(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.recepcion.metodosPedido(actor, await this.tiene(actor));
  }

  @Get('proveedores')
  @ApiOperation({ summary: 'Buscar proveedores activos (?q=, mínimo 2 letras)' })
  async proveedores(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.edicion.buscarProveedores(actor, q, await this.tiene(actor));
  }

  @Get('productos')
  @ApiOperation({
    summary: 'Buscar productos para comprar (?q=&proveedor=), con la tarifa del proveedor',
  })
  async productos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('q') q?: string,
    @Query('proveedor') proveedor?: string,
  ) {
    return this.edicion.buscarProductos(actor, q, proveedor, await this.tiene(actor));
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

  @Post()
  @ApiOperation({ summary: 'Crear una orden en borrador (con líneas opcionales)' })
  @ApiBody({
    schema: {
      example: {
        idProveedor: 12,
        refProveedor: 'COT-881',
        entrega: '2026-12-15',
        lineas: [
          { idProducto: 40, cantidad: '24' },
          { idProducto: 41, cantidad: '6', precio: '15000' },
        ],
      },
    },
  })
  async crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoOrden> {
    return this.edicion.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ficha: líneas con lo recibido y las precomandas, recepciones, facturas, órdenes de venta e historial',
  })
  @ApiResponse({ status: 404, description: '{ error } no existe o no la puede ver' })
  async ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<
    FichaOrdenCompraWeb & {
      acciones: AccionesOrden & AccionesRecepcionOrden & { crearFactura: boolean };
    }
  > {
    const tiene = await this.tiene(actor);
    const ficha = await this.ordenes.ficha(actor, id, tiene);
    const [edicion, recepcion] = await Promise.all([
      this.edicion.acciones(actor, ficha, tiene),
      this.recepcion.acciones(actor, ficha, tiene),
    ]);
    return {
      ...ficha,
      acciones: { ...edicion, ...recepcion, ...this.facturas.accionesOrden(actor, ficha, tiene) },
    };
  }

  @Get(':id/pdf')
  @ApiOperation({
    summary:
      'PDF institucional de la orden (formato de integros), también en borrador para revisarla',
  })
  @ApiResponse({ status: 409, description: '{ error } orden en otra moneda' })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const r = await this.pdfs.pdf(actor, id, await this.tiene(actor));
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/correo')
  @ApiOperation({ summary: 'Panel «Enviar por correo» de la orden de compra (solo validadas)' })
  @ApiResponse({ status: 409, description: '{ error } orden en borrador o cancelada' })
  async prepararCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('plantilla') plantilla?: string,
  ): Promise<PreparacionCorreo> {
    const p = Number(plantilla);
    return this.correo.preparar(
      actor,
      id,
      await this.tiene(actor),
      plantilla && Number.isInteger(p) && p > 0 ? p : null,
    );
  }

  @Post(':id/correo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Deja la orden de compra en la cola de correo con su PDF' })
  async enviarCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    return this.correo.enviar(actor, id, await this.tiene(actor), cuerpo);
  }

  @Get(':id/pedido-linea')
  @ApiOperation({
    summary:
      'Grilla de productos de la orden: los de la línea y del proveedor, con rotación, stock, margen, precios y sugerida',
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
      'Guardar lo pedido en la grilla: cantidad (0 quita) y precio negociado opcional, por producto',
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

  @Patch(':id')
  @ApiOperation({
    summary: 'Cambiar la cabecera (en borrador; después solo ref. del proveedor, entrega y notas)',
  })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoOrden> {
    return this.edicion.editarCabecera(actor, id, cuerpo, await this.tiene(actor));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar una orden en borrador o rechazada' })
  async borrar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.borrar(actor, id, await this.tiene(actor));
  }

  @Post(':id/lineas')
  @HttpCode(200)
  @ApiOperation({ summary: 'Agregar una línea (sin precio: el de la lista del proveedor)' })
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
  @ApiOperation({ summary: 'Quitar una línea' })
  async borrarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ) {
    return this.edicion.borrarLinea(actor, id, idLinea, await this.tiene(actor));
  }

  @Post(':id/validar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Validar (número definitivo); { aprobar: true } valida y aprueba' })
  async validar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoOrden> {
    return this.edicion.validar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/aprobar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Aprobar una orden validada ({ nivel: 2 }: segunda aprobación)' })
  async aprobar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoOrden> {
    return this.edicion.aprobar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/rechazar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rechazar una orden validada ({ motivo })' })
  async rechazar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoOrden> {
    return this.edicion.rechazar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/borrador')
  @HttpCode(200)
  @ApiOperation({ summary: 'Devolver a borrador una orden validada o aprobada' })
  async aBorrador(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ResultadoOrden> {
    return this.edicion.aBorrador(actor, id, await this.tiene(actor));
  }

  @Post(':id/pedir')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Pedir al proveedor una orden aprobada ({ fecha, idMetodo, comentario })',
  })
  @ApiBody({ schema: { example: { fecha: '2026-12-04', idMetodo: 4, comentario: 'Con Juan' } } })
  async pedir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoRecepcion> {
    return this.recepcion.pedir(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancelar una orden aprobada ({ motivo })' })
  async cancelar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoRecepcion> {
    return this.recepcion.cancelar(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reabrir: pedida → aprobada, recibida → parcial → pedida, cancelada, rechazada',
  })
  async reabrir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ResultadoRecepcion> {
    return this.recepcion.reabrir(actor, id, await this.tiene(actor));
  }

  @Get(':id/recepcion')
  @ApiOperation({ summary: 'Lo pendiente por recibir de cada línea y las bodegas permitidas' })
  async porRecibir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.recepcion.porRecibir(actor, id, await this.tiene(actor));
  }

  @Post(':id/recepcion')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Recibir productos ({ lineas: [{ idLinea, cantidad, idAlmacen }], comentario, cerrar })',
  })
  @ApiBody({
    schema: {
      example: { lineas: [{ idLinea: 10, cantidad: '12', idAlmacen: 3 }], cerrar: true },
    },
  })
  async recibir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoRecepcion> {
    return this.recepcion.recibir(actor, id, cuerpo, await this.tiene(actor));
  }

  @Delete(':id/recepcion/:idDespacho')
  @ApiOperation({ summary: 'Deshacer lo recibido en una línea (devuelve el stock si entró)' })
  async deshacerRecepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idDespacho', ParseIntPipe) idDespacho: number,
  ): Promise<ResultadoRecepcion> {
    return this.recepcion.deshacerRecepcion(actor, id, idDespacho, await this.tiene(actor));
  }

  @Post(':id/clasificar-recibido')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Clasificar recibido sin cantidades ({ tipo: total|parcial|nunca|cancelada })',
  })
  async clasificarRecibido(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoRecepcion> {
    return this.recepcion.clasificarRecibido(actor, id, cuerpo, await this.tiene(actor));
  }

  @Post(':id/facturada')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clasificar la orden como facturada' })
  async clasificarFacturada(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ResultadoRecepcion> {
    return this.recepcion.clasificarFacturada(actor, id, await this.tiene(actor));
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos de la orden (documents/fournisseur/commande/<ref>)' })
  async listarDocumentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.ordenes.listarDocumentos(actor, id, await this.tiene(actor));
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
      await this.ordenes.abrirDocumento(actor, id, nombre, await this.tiene(actor)),
      ver,
    );
  }

  @Get(':id/eventos')
  @ApiOperation({ summary: 'Eventos de la agenda de la orden' })
  async eventos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query() consulta: { desde?: string; cantidad?: string },
  ) {
    return this.ordenes.eventos(actor, id, consulta, await this.tiene(actor));
  }
}
