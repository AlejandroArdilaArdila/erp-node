import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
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
  type PromocionFila,
  PromocionesEstadoService,
  PromocionesParametrosService,
  PromocionesWebService,
} from '@erp/domain/productos';

/** Elegir almacenes de una promoción (si no, queda la sucursal del usuario). */
const PERMISO_ALMACENES = 'integros.almacenes.cualquiera';

/**
 * Promociones de integros en la aplicación web (apps/web, ADR 0009): consulta (etapa 1), lanzar,
 * suspender y eliminar (etapa 2) y crear y editar los parámetros (etapa 3, docs/promociones.md).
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
