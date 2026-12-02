import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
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
  type FichaPromocionWeb,
  type PromocionFila,
  PromocionesWebService,
} from '@erp/domain/productos';

/** Promociones de integros en la aplicación web (apps/web, ADR 0009). Solo consulta, por ahora. */
@ApiTags('Web: promociones')
@Controller('web/promociones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.promociones.read')
export class PromocionesWebController {
  constructor(private readonly promociones: PromocionesWebService) {}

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
}
