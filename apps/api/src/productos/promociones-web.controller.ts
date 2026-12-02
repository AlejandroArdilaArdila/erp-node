import {
  Body,
  Controller,
  Delete,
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
  PromocionesEstadoService,
  PromocionesWebService,
} from '@erp/domain/productos';

/**
 * Promociones de integros en la aplicación web (apps/web, ADR 0009): consulta (etapa 1) y lanzar,
 * suspender y eliminar (etapa 2, docs/promociones.md).
 */
@ApiTags('Web: promociones')
@Controller('web/promociones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.promociones.read')
export class PromocionesWebController {
  constructor(
    private readonly promociones: PromocionesWebService,
    private readonly estado: PromocionesEstadoService,
  ) {}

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
    return this.estado.eliminar(actor.entity, id);
  }
}
