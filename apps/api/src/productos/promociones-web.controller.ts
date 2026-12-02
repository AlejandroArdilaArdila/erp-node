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
  type FichaPromocionWeb,
  type OpcionesFormularioPromocion,
  type ProductoBuscado,
  type PromocionFila,
  PromocionesEstadoService,
  PromocionesParametrosService,
  PromocionesProductosService,
  PromocionesTercerosService,
  type ResultadoProductos,
  type ResultadoTerceros,
  cualTerceros,
  PromocionesWebService,
} from '@erp/domain/productos';

/** Elegir almacenes de una promoción (si no, queda la sucursal del usuario). */
const PERMISO_ALMACENES = 'integros.almacenes.cualquiera';

/**
 * Promociones de integros en la aplicación web (apps/web, ADR 0009): consulta (etapa 1), lanzar,
 * suspender y eliminar (etapa 2), crear y editar los parámetros (etapa 3) y sus productos (pasos 4 y
 * 5 de integros; docs/promociones.md).
 */
@ApiTags('Web: promociones')
@Controller('web/promociones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.promociones.read')
export class PromocionesWebController {
  constructor(
    private readonly promociones: PromocionesWebService,
    private readonly estado: PromocionesEstadoService,
    private readonly parametros: PromocionesParametrosService,
    private readonly productos: PromocionesProductosService,
    private readonly terceros: PromocionesTercerosService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Get('formulario/opciones')
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({
    summary: 'Opciones del formulario: niveles de precio, almacenes y el siguiente código',
  })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado): Promise<OpcionesFormularioPromocion> {
    return this.parametros.opciones(
      actor,
      await this.sesiones.tienePermiso(actor, PERMISO_ALMACENES),
    );
  }

  @Post()
  @HttpCode(201)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({ summary: 'Crear una promoción (paso 1: parámetros); queda en edición' })
  @ApiBody({
    schema: {
      example: {
        descripcion: 'Arroz 10 %',
        tipo: 1,
        prioridad: 1,
        inicio: '2026-12-10 08:00',
        fin: '2026-12-31 23:59',
        aplicaA: 1,
        proveedores: 1,
        tipoDescuento: 1,
        descuento: '10',
        validarCosto: true,
        descuentoConIva: true,
        nivelesPrecio: [1],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido (mensajes de integros)' })
  async crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.parametros.crear(
      actor,
      await this.sesiones.tienePermiso(actor, PERMISO_ALMACENES),
      cuerpo,
    );
  }

  @Put(':id')
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({ summary: 'Editar los parámetros de una promoción que no está activa' })
  @ApiResponse({ status: 409, description: '{ error } activa: suspéndala primero' })
  async editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.parametros.editar(
      actor,
      await this.sesiones.tienePermiso(actor, PERMISO_ALMACENES),
      id,
      cuerpo,
    );
  }

  @Post(':id/duplicar')
  @HttpCode(200)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({
    summary:
      'Duplicar con otras fechas: nueva promoción en edición con las mismas condiciones, terceros, almacenes y productos',
  })
  @ApiBody({ schema: { example: { inicio: '2027-01-01 00:00', fin: '2027-01-31 23:59' } } })
  @ApiResponse({ status: 400, description: '{ error } fechas inválidas o anteriores a hoy' })
  duplicar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.parametros.duplicar(actor, id, cuerpo);
  }

  @Get(':id/terceros/:cual')
  @ApiOperation({
    summary:
      'Pasos 2 y 3: clientes o proveedores que coinciden con la búsqueda (q), los elegidos primero',
  })
  buscarTerceros(
    @Param('id', ParseIntPipe) id: number,
    @Param('cual') cual: string,
    @Query('q') q: unknown,
    @Query('elegidos') elegidos?: string,
  ) {
    return this.terceros.buscar(id, cualTerceros(cual), q, elegidos === '1');
  }

  @Post(':id/terceros/:cual')
  @HttpCode(200)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({
    summary:
      'Agregar o quitar clientes o proveedores elegidos (ids, o todos los de una búsqueda); quitar un proveedor retira los productos que solo él surte',
  })
  @ApiBody({ schema: { example: { accion: 'agregar', ids: [10, 11] } } })
  @ApiResponse({ status: 409, description: '{ error } activa, o no aplica a elegidos' })
  cambiarTerceros(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('cual') cual: string,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoTerceros> {
    return this.terceros.terceros(actor, id, cualTerceros(cual), cuerpo);
  }

  @Get(':id/categorias/:cual')
  @ApiOperation({ summary: 'Categorías de clientes o de proveedores, con las elegidas' })
  categorias(@Param('id', ParseIntPipe) id: number, @Param('cual') cual: string) {
    return this.terceros.categorias(id, cualTerceros(cual));
  }

  @Post(':id/categorias/:cual')
  @HttpCode(200)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({ summary: 'Agregar o quitar categorías de clientes o de proveedores' })
  @ApiBody({ schema: { example: { accion: 'quitar', ids: [5] } } })
  cambiarCategorias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('cual') cual: string,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoTerceros> {
    return this.terceros.cambiarCategorias(actor, id, cualTerceros(cual), cuerpo);
  }

  @Get(':id/productos/buscar')
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({
    summary: 'Buscar productos para agregar (referencia, código de barras o nombre)',
  })
  buscarProductos(
    @Param('id', ParseIntPipe) id: number,
    @Query('q') q: unknown,
  ): Promise<ProductoBuscado[]> {
    return this.productos.buscar(id, q);
  }

  @Post(':id/productos')
  @HttpCode(200)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({ summary: 'Agregar productos (paso 4); omite los que se cruzan con otra activa' })
  @ApiBody({ schema: { example: { ids: [101, 102] } } })
  @ApiResponse({ status: 409, description: '{ error } activa: suspéndala primero' })
  agregarProductos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoProductos> {
    return this.productos.agregar(actor, id, cuerpo);
  }

  @Post(':id/productos/quitar')
  @HttpCode(200)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({ summary: 'Quitar productos (paso 4) con sus regalos' })
  @ApiBody({ schema: { example: { ids: [101] } } })
  quitarProductos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoProductos> {
    return this.productos.quitar(actor, id, cuerpo);
  }

  @Patch(':id/productos/:idProducto')
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({ summary: 'Cambiar una cantidad o el descuento propio de un producto (paso 4)' })
  @ApiBody({ schema: { example: { campo: 'cantidadCompra', valor: 2 } } })
  actualizarProducto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idProducto', ParseIntPipe) idProducto: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoProductos> {
    return this.productos.actualizar(actor, id, idProducto, cuerpo);
  }

  @Post(':id/productos/:idProducto/regalos')
  @HttpCode(200)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({ summary: 'Agregar, quitar o cambiar la cantidad de un regalo (tipo 3)' })
  @ApiBody({ schema: { example: { accion: 'agregar', idRegalo: 205, cantidad: 1 } } })
  regalo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('idProducto', ParseIntPipe) idProducto: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoProductos> {
    return this.productos.regalo(actor, id, idProducto, cuerpo);
  }

  @Post(':id/descuentos')
  @HttpCode(200)
  @PermisoWeb('integros.promociones.write')
  @ApiOperation({
    summary: 'Productos con descuento (paso 5, "Compra X lleva Y con descuento")',
  })
  @ApiBody({
    schema: {
      example: { accion: 'aplicar', ids: [301], descuento: '10', cantidadMaxima: '0' },
    },
  })
  descuentos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoProductos> {
    return this.productos.paso5(actor, id, cuerpo);
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Listado de promociones (grilla), con los clientes que compraron' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['activa'] }],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: Array<PromocionFila & { compradores: number }>; total: number }> {
    return this.promociones.consultar(actor.entity, cuerpo);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Ficha: parámetros, clientes, proveedores, almacenes y productos con sus ventas',
  })
  @ApiResponse({ status: 404, description: '{ error: "La promoción no existe." }' })
  ficha(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<FichaPromocionWeb> {
    return this.promociones.ficha(actor.entity, id);
  }

  @Get(':id/compras')
  @ApiOperation({ summary: 'Compras de los productos de la promoción en su vigencia' })
  compras(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.promociones.compras(actor.entity, id);
  }

  @Get(':id/auditoria')
  @ApiOperation({ summary: 'Historial de la promoción y cambios de terceros y productos' })
  auditoria(@Param('id', ParseIntPipe) id: number) {
    return this.promociones.auditoria(id);
  }

  @Post(':id/lanzar')
  @HttpCode(204)
  @PermisoWeb('integros.estadoPromociones.write')
  @ApiOperation({
    summary: 'Lanzar (activar) una promoción en edición o suspendida; avisa a los POS',
  })
  @ApiResponse({
    status: 409,
    description: '{ error, detalles? } por qué no se puede lanzar (con los productos afectados)',
  })
  lanzar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.estado.lanzar(actor, id);
  }

  @Post(':id/suspender')
  @HttpCode(204)
  @PermisoWeb('integros.estadoPromociones.write')
  @ApiOperation({ summary: 'Suspender una promoción activa; avisa a los POS' })
  @ApiResponse({ status: 409, description: '{ error: "Solo se suspenden promociones activas." }' })
  suspender(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.estado.suspender(actor, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('integros.promociones.delete')
  @ApiOperation({
    summary: 'Eliminar una promoción que no está activa y con la que nadie ha comprado',
  })
  @ApiResponse({ status: 409, description: '{ error } activa o con compras' })
  eliminar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.estado.eliminar(actor, id);
  }
}
