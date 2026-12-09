import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  type EstadoTienda,
  type ProductoTiendaFila,
  ProductosTiendaService,
} from '@erp/domain/tienda-en-linea';

/** Marcar, encolar y excluir (permiso "Sincronizar" del módulo integrosecommerce). */
const SINCRONIZAR = 'integrosecommerce.sync';

/**
 * Tienda en línea, productos a sincronizar (reemplaza custom/integrosecommerce/productos.php salvo
 * el envío inmediato a la tienda, que sigue en el ERP actual).
 */
@ApiTags('Web: tienda en línea')
@Controller('web/tienda-en-linea/productos')
@UseGuards(SesionWebGuard)
@PermisoWeb('integrosecommerce.read')
export class ProductosTiendaWebController {
  constructor(private readonly productos: ProductosTiendaService) {}

  @Get('estado')
  @ApiOperation({ summary: 'Estado de la sincronización y totales de la cola' })
  estado(): Promise<EstadoTienda> {
    return this.productos.estado();
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Productos de la tienda y su estado en la cola (grilla)' })
  @ApiBody({
    schema: {
      example: {
        desde: 0,
        cantidad: 50,
        filtros: [{ campo: 'estado', operador: 'igual', valores: ['pendientes'] }],
      },
    },
  })
  consulta(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ filas: ProductoTiendaFila[]; total: number }> {
    return this.productos.consultar(actor.entity, cuerpo);
  }

  @Post('pendientes')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Marcar como pendientes (datos, precio, imágenes y stock)' })
  @ApiBody({ schema: { example: { ids: [26, 5070] } } })
  @ApiResponse({ status: 404, description: '{ error } alguno de los productos no existe' })
  pendientes(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.productos.marcarPendientes(actor.entity, cuerpo);
  }

  @Post('encolar-todos')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Encolar todos los productos con "E-Commerce"' })
  encolarTodos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.productos.encolarTodos(actor.entity);
  }

  @Post('excluir')
  @HttpCode(200)
  @PermisoWeb(SINCRONIZAR)
  @ApiOperation({ summary: 'Excluir de la sincronización automática (o incluir de nuevo)' })
  @ApiBody({ schema: { example: { ids: [26], excluir: true } } })
  excluir(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.productos.excluir(actor.entity, cuerpo);
  }
}
