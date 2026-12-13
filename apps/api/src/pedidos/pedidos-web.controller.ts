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
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { FacturaDesdePedidoService } from '@erp/domain/facturacion';
import {
  PedidosCabeceraService,
  PedidosCorreoService,
  PedidosEdicionService,
  PedidosLineasService,
  PedidosPdfService,
  PedidosWebService,
  type TienePermisoPedido,
} from '@erp/domain/pedidos';
import type { CorreoEncolado, PreparacionCorreo } from '@erp/domain/correo';

/**
 * Pedidos de venta de la aplicación web: listado, ficha (PD1), cambios de estado (PD2) y la
 * factura en borrador desde el pedido y el PDF (PD3), crear el pedido y cambiar su cabecera (PD4a)
 * y sus productos (PD4b). Permiso de Dolibarr «Leer pedidos de clientes» (commande.lire); cada
 * acción exige además el suyo.
 */
@ApiTags('Web: pedidos')
@Controller('web/pedidos')
@UseGuards(SesionWebGuard)
@PermisoWeb('commande.lire')
export class PedidosWebController {
  constructor(
    private readonly pedidos: PedidosWebService,
    private readonly edicion: PedidosEdicionService,
    private readonly factura: FacturaDesdePedidoService,
    private readonly sesiones: SesionWebService,
    private readonly documento: PedidosPdfService,
    private readonly correo: PedidosCorreoService,
    private readonly cabecera: PedidosCabeceraService,
    private readonly lineas: PedidosLineasService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoPedido> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado con grilla del servidor y totales de lo filtrado' })
  async consulta(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.pedidos.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('consulta/resumen')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Indicadores (KPI) del listado de pedidos con los filtros de la grilla',
  })
  async resumen(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.pedidos.resumen(actor, cuerpo, await this.tiene(actor));
  }

  @Get('opciones')
  @ApiOperation({
    summary: 'Listas del formulario: condiciones, modos, tiempos de entrega, orígenes y extras',
  })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.cabecera.opciones(actor, await this.tiene(actor));
  }

  @Get('clientes')
  @ApiOperation({ summary: 'Buscar clientes para un pedido nuevo (q: mínimo 2 letras)' })
  async clientes(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q: unknown) {
    return this.cabecera.buscarClientes(actor, q, await this.tiene(actor));
  }

  @Get('clientes/:id/contactos')
  @ApiOperation({ summary: 'Contactos activos del cliente' })
  async contactos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.cabecera.contactos(actor, id, await this.tiene(actor));
  }

  @Get('productos')
  @ApiOperation({ summary: 'Productos en venta por referencia, nombre o código de barras' })
  async productos(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q: unknown) {
    return this.lineas.buscarProductos(actor, q, await this.tiene(actor));
  }

  @Post(':id/lineas')
  @ApiOperation({ summary: 'Agregar un producto al pedido en borrador (action=addline)' })
  @ApiResponse({ status: 400, description: '{ error } precio mínimo, stock o datos inválidos' })
  @ApiResponse({
    status: 409,
    description: '{ error } el pedido no está en borrador o tiene facturas',
  })
  async agregarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.lineas.agregarLinea(actor, id, cuerpo, await this.tiene(actor));
  }

  @Patch(':id/lineas/:idLinea')
  @ApiOperation({ summary: 'Cambiar una línea del pedido en borrador (action=updateline)' })
  async editarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
    @Body() cuerpo: unknown,
  ) {
    return this.lineas.editarLinea(actor, id, idLinea, cuerpo, await this.tiene(actor));
  }

  @Delete(':id/lineas/:idLinea')
  @ApiOperation({ summary: 'Quitar una línea del pedido en borrador (action=confirm_deleteline)' })
  async borrarLinea(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idLinea', ParseIntPipe) idLinea: number,
  ) {
    return this.lineas.borrarLinea(actor, id, idLinea, await this.tiene(actor));
  }

  @Post()
  @ApiOperation({ summary: 'Crear un pedido en borrador (ficha de integros, action=add)' })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cabecera.crear(actor, cuerpo, await this.tiene(actor));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Cambiar la cabecera o las notas del pedido' })
  @ApiResponse({ status: 409, description: '{ error } el estado no permite el cambio' })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cabecera.editarCabecera(actor, id, cuerpo, await this.tiene(actor));
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Ficha: cabecera, líneas, facturas y presupuestos vinculados, y acciones permitidas',
  })
  @ApiResponse({ status: 404, description: '{ error } el pedido no existe o no está a su alcance' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    const tiene = await this.tiene(actor);
    const ficha = await this.pedidos.ficha(actor, id, tiene);
    return { ...ficha, acciones: await this.edicion.accionesDeFicha(actor, ficha, tiene) };
  }

  @Get(':id/pdf')
  @ApiOperation({ summary: 'PDF del pedido (formato orden_venta_simple de integros)' })
  @ApiResponse({ status: 409, description: '{ error } el pedido está en otra moneda' })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<StreamableFile> {
    const r = await this.documento.pdf(actor, id, await this.tiene(actor));
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }

  @Get(':id/correo')
  @ApiOperation({ summary: 'Panel «Enviar por correo» del pedido (solo validados)' })
  @ApiResponse({ status: 409, description: '{ error } pedido en borrador o cancelado' })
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
  @ApiOperation({ summary: 'Deja el pedido en la cola de correo con su PDF' })
  async enviarCorreo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    return this.correo.enviar(actor, id, await this.tiene(actor), cuerpo);
  }

  @Post(':id/validar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Validar el borrador (ref definitiva, CommandeIntegros::valid)' })
  @ApiResponse({ status: 409, description: '{ error } no está en borrador, sin líneas o stock' })
  async validar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.validar(actor, id, await this.tiene(actor));
  }

  @Post(':id/borrador')
  @HttpCode(200)
  @ApiOperation({ summary: 'Volver a borrador un pedido validado sin facturas (setDraft)' })
  async aBorrador(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.aBorrador(actor, id, await this.tiene(actor));
  }

  @Post(':id/cerrar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clasificar como entregado (cloture)' })
  async cerrar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.cerrar(actor, id, await this.tiene(actor));
  }

  @Post(':id/anular')
  @HttpCode(200)
  @ApiOperation({ summary: 'Anular un pedido validado (cancel)' })
  async anular(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.anular(actor, id, await this.tiene(actor));
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @ApiOperation({ summary: 'Reabrir un pedido entregado o anulado (set_reopen)' })
  async reabrir(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.reabrir(actor, id, await this.tiene(actor));
  }

  @Post(':id/facturado')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clasificar como facturado (classifyBilled)' })
  async facturado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.clasificarFacturado(actor, id, true, await this.tiene(actor));
  }

  @Post(':id/no-facturado')
  @HttpCode(200)
  @ApiOperation({ summary: 'Clasificar como no facturado (classifyUnBilled)' })
  async noFacturado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.edicion.clasificarFacturado(actor, id, false, await this.tiene(actor));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Eliminar el pedido (sin facturas ni despachos vinculados)' })
  async borrar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.edicion.borrar(actor, id, await this.tiene(actor));
  }

  @Get(':id/factura')
  @ApiOperation({
    summary: 'Formulario de la factura desde el pedido: condición, modo, contacto y líneas',
  })
  @ApiResponse({ status: 409, description: '{ error } el pedido no se puede facturar' })
  async formularioFactura(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.factura.formulario(actor, id, await this.tiene(actor), this.edicion);
  }

  @Post(':id/factura')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crear la factura en borrador con las líneas elegidas del pedido' })
  @ApiResponse({ status: 409, description: '{ error } el pedido no se puede facturar' })
  async crearFactura(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.factura.crear(actor, id, cuerpo, await this.tiene(actor), this.edicion);
  }
}
