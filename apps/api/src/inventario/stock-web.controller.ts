import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type BodegaFila,
  ConsultaStockService,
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
  constructor(private readonly stock: ConsultaStockService) {}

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
}
