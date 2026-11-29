import { Controller, Get, Param, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiKeyGuard } from '@erp/domain/auth';
import { ProductosClienteService } from '@erp/domain/productos';
import { entradaLaravel, phpEntero, responderJsonPhp } from '@erp/shared';

/** Productos asignados a clientes (catálogo de la app de pedidos). Mantiene las URLs de apipos. */
@ApiTags('Productos')
@ApiSecurity('DolApiKey')
@Controller('api.php')
@UseGuards(ApiKeyGuard)
export class ProductosClienteController {
  constructor(private readonly productosCliente: ProductosClienteService) {}

  /** Portado de ProductoController@getClienteProductos (apipos): `idcliente` en la query. */
  @Get('integrosone/productos/clientes')
  @ApiOperation({
    summary: 'Productos de un cliente (idcliente) o todos los clientes con productos (0)',
  })
  async listar(@Query() q: unknown, @Res() res: Response): Promise<void> {
    responderJsonPhp(res, await this.productosCliente.listar(entradaLaravel(q, {})));
  }

  /** Portado de ClientesController@getProductosCliente (apipos): el id va en la URL. */
  @Get(['integrosone/productos/clientes/:id', 'integrosapk/productos/clientes/:id'])
  @ApiOperation({ summary: 'Productos asignados al cliente' })
  async delCliente(
    @Param('id') id: string,
    @Query() q: unknown,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.productosCliente.listar({ ...entradaLaravel(q, {}), idcliente: phpEntero(id) }),
    );
  }
}
