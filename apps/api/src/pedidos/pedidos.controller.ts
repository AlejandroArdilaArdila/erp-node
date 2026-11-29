import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiKeyGuard,
  DirectorioUsuariosService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { CotizacionesService, type FuentesCotizacion } from '@erp/domain/facturacion';
import { PedidosService } from '@erp/domain/pedidos';
import { ProductosService } from '@erp/domain/productos';
import { TercerosService } from '@erp/domain/terceros';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';

/** Órdenes de venta, preórdenes y validación de pedidos locales. Mantiene las URLs de apipos. */
@ApiTags('OrdenVenta')
@ApiSecurity('DolApiKey')
@Controller()
@UseGuards(ApiKeyGuard)
export class PedidosController {
  private readonly fuentes: FuentesCotizacion;

  constructor(
    private readonly pedidos: PedidosService,
    private readonly cotizaciones: CotizacionesService,
    directorio: DirectorioUsuariosService,
    terceros: TercerosService,
    productos: ProductosService,
  ) {
    this.fuentes = {
      usuarios: (ids) => directorio.nombresPorIds(ids),
      clientes: (ids) => terceros.basicosPorIds(ids),
      productos: (ids) => productos.basicosPorIds(ids),
      preciosVigentes: (ids) => productos.preciosVigentes(ids),
    };
  }

  /** Portado de OrdenVentaController@crear (apipos). */
  @Post('api.php/integrospos/ordenventa/crear')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crea una orden de venta de Dolibarr en borrador "(PROVn)"' })
  @ApiResponse({ status: 401, description: 'Faltan datos o cliente/producto inexistente' })
  @ApiResponse({ status: 403, description: 'employeeId de otro usuario sin ser administrador' })
  async crearOrden(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.pedidos.crearOrdenVenta(entradaLaravel(q, c), usuario));
  }

  /** Portado de PreordenController@crear (apipos). */
  @Post('api.php/integrospos/preorden/crear')
  @HttpCode(200)
  @ApiOperation({ summary: 'Crea una pre-orden "PRE-YYYY-NNNN" en borrador' })
  @ApiResponse({
    status: 409,
    description: 'order_reference ya existe (DUPLICATE_ORDER_REFERENCE)',
  })
  async crearPreorden(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.pedidos.crearPreorden(entradaLaravel(q, c), usuario));
  }

  /** Portado de FacturacionController@validarPedidosMasivo (apipos). */
  @Post('pedidos/erp/validar-masivo')
  @HttpCode(200)
  @ApiOperation({ summary: 'Valida un lote de pedidos locales contra sus facturas en el ERP' })
  async validarMasivo(
    @Query() q: unknown,
    @Body() c: unknown,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.cotizaciones.validarPedidosMasivo(entradaLaravel(q, c), this.fuentes),
    );
  }
}
