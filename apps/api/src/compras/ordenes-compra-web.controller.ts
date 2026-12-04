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
  type FichaOrdenCompraWeb,
  OrdenesCompraEdicionService,
  OrdenesCompraService,
  type ResultadoOrden,
  type TienePermisoCompras,
} from '@erp/domain/compras';
import { archivoDocumento } from '../comun/archivo-documento.js';

/**
 * Órdenes de compra de la aplicación web (apps/web, ADR 0009): consulta, y crear, editar,
 * validar, aprobar, rechazar, devolver a borrador y borrar (los permisos de cada acción los
 * revisa el servicio).
 */
@ApiTags('Web: órdenes de compra')
@Controller('web/compras/ordenes')
@UseGuards(SesionWebGuard)
@PermisoWeb('fournisseur.commande.lire')
export class OrdenesCompraWebController {
  constructor(
    private readonly ordenes: OrdenesCompraService,
    private readonly edicion: OrdenesCompraEdicionService,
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
  ): Promise<FichaOrdenCompraWeb & { acciones: AccionesOrden }> {
    const tiene = await this.tiene(actor);
    const ficha = await this.ordenes.ficha(actor, id, tiene);
    return { ...ficha, acciones: await this.edicion.acciones(actor, ficha, tiene) };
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
