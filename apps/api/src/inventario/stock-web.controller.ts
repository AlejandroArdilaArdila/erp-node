import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type BodegaFila,
  type BodegaGuardada,
  BodegasService,
  ConsultaStockService,
  type FichaBodega,
  type KardexProducto,
  type LineaTraslado,
  type TrasladoFila,
  type TrasladoHecho,
  TrasladosService,
  type ExistenciaFila,
  type MovimientoFila,
  type ResumenStock,
} from '@erp/domain/inventario';

const EJEMPLO = {
  schema: {
    example: {
      desde: 0,
      cantidad: 50,
      orden: null,
      filtros: [{ campo: 'ref', operador: 'contiene', valores: ['arroz'] }],
    },
  },
};

/** Stock y almacenes de la aplicación web (apps/web, ADR 0009). Solo consulta. */
@ApiTags('Web: stock')
@Controller('web/stock')
@UseGuards(SesionWebGuard)
@PermisoWeb('stock.lire')
export class StockWebController {
  constructor(
    private readonly stock: ConsultaStockService,
    private readonly bodegasFicha: BodegasService,
    private readonly traslados: TrasladosService,
  ) {}

  @Get('resumen')
  @ApiOperation({
    summary: 'Totales (bodegas, productos con existencias, negativos, valor) y causas',
  })
  resumen(@UsuarioActual() actor: UsuarioAutenticado): Promise<ResumenStock> {
    return this.stock.resumen(actor.entity);
  }

  @Post('bodegas/consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Bodegas con sus existencias y valor (grilla)' })
  @ApiBody(EJEMPLO)
  @ApiResponse({ status: 400, description: '{ error: "Consulta inválida (…)." }' })
  bodegas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: BodegaFila[]; total: number }> {
    return this.stock.bodegas(actor.entity, cuerpo);
  }

  @Post('movimientos/consulta')
  @HttpCode(200)
  @PermisoWeb('stock.mouvement.lire')
  @ApiOperation({ summary: 'Movimientos de inventario (grilla)' })
  @ApiBody(EJEMPLO)
  movimientos(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: MovimientoFila[]; total: number }> {
    return this.stock.movimientos(actor.entity, cuerpo);
  }

  @Post('existencias/consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Existencias por producto y bodega (grilla)' })
  @ApiBody(EJEMPLO)
  existencias(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ExistenciaFila[]; total: number }> {
    return this.stock.existencias(actor.entity, cuerpo);
  }

  // ── Ficha de bodega ─────────────────────────────────────────────────────────────────────

  @Get('bodegas/lista')
  @ApiOperation({ summary: 'Todas las bodegas (id, ref, padre, estado) para elegir' })
  lista(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.bodegasFicha.lista(actor);
  }

  @Get('bodegas/:id')
  @ApiOperation({ summary: 'Ficha de la bodega' })
  @ApiResponse({ status: 404, description: '{ error: "La bodega no existe." }' })
  bodega(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<BodegaGuardada> {
    return this.bodegasFicha.ficha(actor, id);
  }

  @Post('bodegas')
  @PermisoWeb('stock.creer')
  @ApiOperation({ summary: 'Crear bodega (con su centro de costos si MAIN_INFO_COSTCENTER)' })
  @ApiBody({
    schema: { example: { ref: 'Bodega Norte', lugar: 'Norte', estado: 1, idPadre: null } },
  })
  @ApiResponse({ status: 409, description: '{ error } referencia repetida' })
  crearBodega(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<FichaBodega> {
    return this.bodegasFicha.crear(actor, cuerpo);
  }

  @Put('bodegas/:id')
  @PermisoWeb('stock.creer')
  @ApiOperation({ summary: 'Editar bodega (cerrarla: estado 0)' })
  actualizarBodega(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<FichaBodega> {
    return this.bodegasFicha.actualizar(actor, id, cuerpo);
  }

  // ── Traslados internos ──────────────────────────────────────────────────────────────────

  @Post('traslados/consulta')
  @HttpCode(200)
  @PermisoWeb('integros.traslados.historial')
  @ApiOperation({ summary: 'Historial de traslados internos (grilla)' })
  @ApiBody(EJEMPLO)
  historial(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: TrasladoFila[]; total: number }> {
    return this.traslados.historial(actor.entity, cuerpo);
  }

  @Get('traslados/productos')
  @PermisoWeb('integros.traslados.generar')
  @ApiOperation({ summary: 'Productos con existencias en la bodega de origen (búsqueda)' })
  productosTraslado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('origen') origen: string | undefined,
    @Query('buscar') buscar: string | undefined,
  ) {
    return this.traslados.productos(actor, Number(origen), buscar);
  }

  @Get('traslados/:id')
  @PermisoWeb('integros.traslados.historial')
  @ApiOperation({ summary: 'Traslado con sus líneas' })
  detalleTraslado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<TrasladoFila & { lineas: LineaTraslado[] }> {
    return this.traslados.detalle(actor, id);
  }

  @Post('traslados/:id/anular')
  @HttpCode(200)
  @PermisoWeb('integros.traslados.anular')
  @ApiOperation({ summary: 'Anular traslado: devuelve la mercancía del destino al origen' })
  @ApiResponse({
    status: 409,
    description: '{ error } ya anulado, con correcciones o sin existencias',
  })
  anular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ ref: string; productos: number }> {
    return this.traslados.anular(actor, id);
  }

  // ── Kárdex ──────────────────────────────────────────────────────────────────────────────

  @Get('kardex/productos')
  @PermisoWeb('stock.mouvement.lire')
  @ApiOperation({ summary: 'Buscar productos para el kárdex (ref, nombre o código de barras)' })
  productosKardex(@UsuarioActual() actor: UsuarioAutenticado, @Query('buscar') buscar?: string) {
    return this.stock.buscarProductos(actor.entity, buscar);
  }

  @Get('kardex')
  @PermisoWeb('stock.mouvement.lire')
  @ApiOperation({
    summary:
      'Kárdex de un producto valorizado por promedio ponderado (?producto=&bodega=&desde=&hasta=)',
  })
  kardex(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query() consulta: { producto?: string; bodega?: string; desde?: string; hasta?: string },
  ): Promise<KardexProducto> {
    return this.stock.kardex(actor.entity, consulta);
  }

  @Post('traslados')
  @PermisoWeb('integros.traslados.generar')
  @ApiOperation({ summary: 'Trasladar mercancía entre bodegas (TRAS-xxxxxxx)' })
  @ApiBody({
    schema: {
      example: {
        origen: 2,
        destino: 3,
        nota: 'Surtido',
        lineas: [{ idProducto: 120, cantidad: '6' }],
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error, errores } existencias insuficientes…' })
  trasladar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<TrasladoHecho> {
    return this.traslados.trasladar(actor, cuerpo);
  }
}
