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
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  ComprasSugeridasOrdenesService,
  ComprasSugeridasService,
  ConfiguracionComprasSugeridasService,
  ExcelComprasSugeridasService,
  FormulasComprasSugeridasService,
  HistorialComprasSugeridasService,
  HistorialOrdenesSugeridasService,
  type OrdenSugeridaHistorial,
  type OpcionesComprasSugeridas,
  type ResultadoComprasSugeridas,
  type ResultadoOrdenSugerida,
  type TienePermisoCompras,
} from '@erp/domain/compras';

/**
 * Compras sugeridas de la aplicación web (apps/web, ADR 0009): qué comprar según el consumo de
 * cada producto, con los filtros de la pantalla de integros.
 */
@ApiTags('Web: compras sugeridas')
@Controller('web/compras/sugeridas')
@UseGuards(SesionWebGuard)
@PermisoWeb('fournisseur.commande.lire')
export class ComprasSugeridasWebController {
  constructor(
    private readonly sugeridas: ComprasSugeridasService,
    private readonly ordenes: ComprasSugeridasOrdenesService,
    private readonly configuracion: ConfiguracionComprasSugeridasService,
    private readonly formulas: FormulasComprasSugeridasService,
    private readonly historial: HistorialComprasSugeridasService,
    private readonly historialOrdenes: HistorialOrdenesSugeridasService,
    private readonly excel: ExcelComprasSugeridasService,
    private readonly sesiones: SesionWebService,
  ) {}

  private async tiene(actor: UsuarioAutenticado): Promise<TienePermisoCompras> {
    if (actor.admin) return () => true;
    const { permisos } = await this.sesiones.perfil(actor);
    return (p) => permisos.some((x) => x === p || x.startsWith(`${p}.`));
  }

  @Get('opciones')
  @ApiOperation({
    summary: 'Períodos, fuente del precio, almacenes que puede elegir y categorías para filtrar',
  })
  async opciones(@UsuarioActual() actor: UsuarioAutenticado): Promise<OpcionesComprasSugeridas> {
    return this.sugeridas.opciones(actor, await this.tiene(actor));
  }

  @Get('formulas')
  @ApiOperation({
    summary:
      'Proveedores con precio de proveedor y su fórmula de pedido (?q= busca por nombre o código)',
  })
  async listarFormulas(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.formulas.listar(actor, q);
  }

  @Post('formulas')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Fórmula de pedido de uno o varios proveedores ("" la quita); una auditoría por proveedor',
  })
  @ApiBody({ schema: { example: { proveedores: [137, 139], formula: 'x1.5' } } })
  @ApiResponse({ status: 403, description: '{ error } sin permiso de crear órdenes de compra' })
  async guardarFormulas(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.formulas.guardar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('excel')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Excel por proveedor: una hoja por proveedor (hasta 20) con los productos cuyo mejor precio es suyo',
  })
  @ApiBody({ schema: { example: { proveedores: [137, 139], parametros: { periodo: 'week' } } } })
  async excelPorProveedor(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<StreamableFile> {
    const a = await this.excel.generar(actor, cuerpo, await this.tiene(actor));
    return new StreamableFile(a.contenido, {
      type: a.tipo,
      disposition: `attachment; filename="${a.nombre}"`,
      length: a.contenido.length,
    });
  }

  @Post('ordenes-creadas/consulta')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Órdenes de compra creadas desde Compras sugeridas, con su ref, estado y total actuales (grilla del servidor)',
  })
  @ApiBody({ schema: { example: { desde: 0, cantidad: 50, orden: null, filtros: [] } } })
  async ordenesCreadas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: OrdenSugeridaHistorial[]; total: number }> {
    return this.historialOrdenes.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Get('historial')
  @ApiOperation({
    summary: 'Análisis guardados, del más reciente (?q= notas o usuario, ?desde=&cantidad=)',
  })
  async listarHistorial(
    @Query('q') q?: string,
    @Query('desde') desde?: string,
    @Query('cantidad') cantidad?: string,
  ) {
    return this.historial.listar(q, desde, cantidad);
  }

  @Get('historial/:id')
  @ApiOperation({ summary: 'Un análisis guardado: filtros y productos' })
  async verHistorial(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.historial.ver(actor, id);
  }

  @Post('historial')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Guardar el análisis actual: recalcula con los mismos filtros de la grilla y lo guarda con sus notas',
  })
  @ApiBody({
    schema: {
      example: {
        notas: 'Revisión semanal',
        consulta: { filtros: [], orden: null, parametros: { periodo: 'week', almacenes: [] } },
      },
    },
  })
  async guardarHistorial(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.historial.guardar(actor, cuerpo, await this.tiene(actor));
  }

  @Delete('historial/:id')
  @ApiOperation({ summary: 'Eliminar un análisis (quien lo guardó o un administrador)' })
  async borrarHistorial(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.historial.borrar(actor, id);
  }

  @Post('configuracion')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Configuración de la grilla para todos: fuente del precio de compra y si el precio negociado va con IVA',
  })
  @ApiBody({ schema: { example: { fuente: 'ultima_factura', negociadoConIva: true } } })
  @ApiResponse({ status: 403, description: '{ error } sin permiso de crear órdenes de compra' })
  async guardarConfiguracion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.configuracion.guardar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Productos con su consumo, urgencia y cantidad sugerida (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        orden: null,
        filtros: [{ campo: 'urgencia', operador: 'igual', valores: ['quiebre', 'critico'] }],
        parametros: {
          periodo: 'week',
          fechaInicio: null,
          fechaFin: null,
          almacenes: [],
          categoriasProducto: [],
          categoriasProveedor: [],
          soloPendientes: false,
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  async consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoComprasSugeridas> {
    return this.sugeridas.consultar(actor, cuerpo, await this.tiene(actor));
  }

  @Post('ordenes')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Crear órdenes de compra en borrador (una por almacén) con los productos elegidos',
  })
  @ApiBody({
    schema: {
      example: {
        idProveedor: 12,
        periodo: 'week',
        ordenes: [
          {
            idAlmacen: 3,
            lineas: [{ idProducto: 101, cantidad: '24', precioNegociado: null }],
          },
        ],
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "Elija el proveedor" }' })
  @ApiResponse({
    status: 403,
    description: '{ error: "No tiene permiso para crear órdenes de compra." }',
  })
  async crearOrdenes(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ ordenes: ResultadoOrdenSugerida[] }> {
    return this.ordenes.crearOrdenes(actor, cuerpo, await this.tiene(actor));
  }
}
