import { Body, Controller, Get, Headers, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ConfiguracionUsuarioService,
  type UsuarioAutenticado,
  UsuarioOProveedor,
  VendedorOProveedorGuard,
} from '@erp/domain/auth';
import { ClientesCompletosService, MensajePedidoService } from '@erp/domain/terceros';
import {
  entradaLaravel,
  LimiteSolicitudes,
  LimiteSolicitudesGuard,
  responderJsonPhp,
} from '@erp/shared';

/**
 * Rutas de la app de pedidos (integrosapk / integrosone) que aceptan la
 * DOLAPIKEY de un vendedor o la de un proveedor. Mantiene las URLs de apipos.
 */
@ApiTags('App')
@ApiSecurity('DolApiKey')
@Controller()
@UseGuards(LimiteSolicitudesGuard, VendedorOProveedorGuard)
export class AppMovilController {
  constructor(
    private readonly clientes: ClientesCompletosService,
    private readonly configuracion: ConfiguracionUsuarioService,
    private readonly mensajes: MensajePedidoService,
  ) {}

  /** Portado de ClientesController@clientesCompletos (apipos). */
  @Get('api.php/integrosone/app/clientesCompletos')
  @LimiteSolicitudes(60)
  @ApiOperation({ summary: 'Clientes activos con contactos, movimientos y cartera vencida' })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  async clientesCompletos(
    @UsuarioOProveedor() usuario: UsuarioAutenticado | null,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.clientes.listar(usuario?.id ?? null));
  }

  /** Portado de ConfiguracionUsuarioController@obtener (apipos). */
  @Get('api.php/integrosone/configuracionUsuario')
  @LimiteSolicitudes(60)
  @ApiOperation({ summary: 'Configuración del usuario de la DOLAPIKEY (módulo iapk)' })
  async configuracionUsuario(
    @UsuarioOProveedor() usuario: UsuarioAutenticado | null,
    @Headers('dolapikey') apiKey: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      usuario
        ? await this.configuracion.obtener(usuario, apiKey ?? '')
        : await this.configuracion.paraProveedor(),
    );
  }

  /** Portado de CorreoController@enviarMensajePedido (apipos). */
  @Post('api.php/integrosapk/app/enviarMensajePedido')
  @LimiteSolicitudes(30)
  @ApiOperation({ summary: 'Correo al cliente con el PDF de la factura (opcional)' })
  @ApiResponse({ status: 422, description: 'Parámetros inválidos' })
  async enviarMensajePedido(
    @UsuarioOProveedor() usuario: UsuarioAutenticado | null,
    @Query() q: unknown,
    @Body() c: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const r = await this.mensajes.enviar(entradaLaravel(q, c), usuario === null);
    responderJsonPhp(res, r.cuerpo, r.status);
  }
}
