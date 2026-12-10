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
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { PedidosWebService, type TienePermisoPedido } from '@erp/domain/pedidos';

/**
 * Pedidos de venta de la aplicación web (PD1): listado y ficha de consulta. Permiso de Dolibarr
 * «Leer pedidos de clientes» (commande.lire). Crear, editar, validar, cerrar, anular, facturar y el
 * PDF siguen en Dolibarr.
 */
@ApiTags('Web: pedidos')
@Controller('web/pedidos')
@UseGuards(SesionWebGuard)
@PermisoWeb('commande.lire')
export class PedidosWebController {
  constructor(
    private readonly pedidos: PedidosWebService,
    private readonly sesiones: SesionWebService,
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

  @Get(':id')
  @ApiOperation({ summary: 'Ficha: cabecera, líneas, facturas y presupuestos vinculados' })
  @ApiResponse({ status: 404, description: '{ error } el pedido no existe o no está a su alcance' })
  async ficha(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.pedidos.ficha(actor, id, await this.tiene(actor));
  }
}
