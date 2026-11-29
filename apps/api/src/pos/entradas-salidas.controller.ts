import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiKeyGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { EntradasSalidasService, RespaldosPosService } from '@erp/domain/pos';
import { ProductosService, type ServiciosCorresponsalLegado } from '@erp/domain/productos';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';

/**
 * Entradas y salidas de efectivo y recibos de caja del POS. Mantiene las URLs
 * de apipos (EntradasalidasController); todas requieren DOLAPIKEY.
 */
@ApiTags('Entradasalidas')
@ApiSecurity('DolApiKey')
@Controller('api.php')
@UseGuards(ApiKeyGuard)
export class EntradasSalidasController {
  constructor(
    private readonly movimientos: EntradasSalidasService,
    private readonly productos: ProductosService,
    private readonly respaldos: RespaldosPosService,
  ) {}

  /** Portado de EntradasalidasController@serviciosCorresponsal (apipos). */
  @Post('integrospos/entradasalidas/serviciosCorresponsal')
  @HttpCode(200)
  @ApiOperation({ summary: 'Servicios de corresponsal bancario (consignación / retiro)' })
  @ApiResponse({ status: 200, description: '{ status, consignacion, retiro, mal_configurado }' })
  serviciosCorresponsal(): Promise<ServiciosCorresponsalLegado> {
    return this.productos.serviciosCorresponsal();
  }

  /** Portado de EntradasalidasController@createApp (apipos). */
  @Post('integrospos/entradasalidas/create')
  @HttpCode(200)
  @ApiOperation({ summary: 'Registra una entrada (1) o salida (2) de efectivo de la caja' })
  @ApiBody({
    schema: {
      example: {
        monto: 50000,
        tipo: 2,
        fk_usuario: 1,
        descripcion: 'Retiro Nequi',
        refLocal: 'ES-LOCAL-0001',
        fk_caja_local: 'CAJA-LOCAL-001',
        fk_product: 11,
        metodos_pago: [{ idMetodo: 1, valor: 50000 }],
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Fila del procedimiento: { id, ref, status: 0, ... }' })
  @ApiResponse({ status: 400, description: 'El procedimiento rechazó el movimiento' })
  @ApiResponse({ status: 401, description: '{ message: "El campo \'tipo\' debe ser 1 ..." }' })
  async crear(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.movimientos.crear(entradaLaravel(query, cuerpo), usuario));
  }

  /** Portado de EntradasalidasController@crearReciboCaja (apipos). */
  @Post('integros/contabilidad/crearReciboCajaPOS')
  @HttpCode(200)
  @ApiOperation({ summary: 'Recibo de caja: abono a factura (1), anticipo (2) o libre (3)' })
  @ApiResponse({ status: 200, description: 'Fila del procedimiento con status 1' })
  @ApiResponse({ status: 400, description: 'El procedimiento rechazó el recibo' })
  async crearReciboCaja(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.movimientos.crearReciboCaja(entradaLaravel(query, cuerpo), usuario),
    );
  }

  /** Portado de EntradasalidasController@backupEntradaSalida (apipos). */
  @Post('integrospos/pos/backup/entradaSalida')
  @HttpCode(200)
  @ApiOperation({ summary: 'Respaldo de una entrada/salida tal como la registró el POS' })
  @ApiResponse({ status: 200, description: '{ ok: true }' })
  respaldar(@Query() query: unknown, @Body() cuerpo: unknown): Promise<{ ok: true }> {
    return this.movimientos.respaldar(entradaLaravel(query, cuerpo));
  }

  /** Portado de FacturacionController@backupPedido (apipos). */
  @Post('integrospos/pos/backup/pedido')
  @HttpCode(200)
  @ApiOperation({ summary: 'Respaldo de un pedido tal como lo registró el POS' })
  respaldarPedido(@Query() query: unknown, @Body() cuerpo: unknown): Promise<{ ok: true }> {
    return this.respaldos.pedido(entradaLaravel(query, cuerpo));
  }

  /** Portado de NotaCreditoController@backupNotaCredito (apipos). */
  @Post('integrospos/pos/backup/notaCredito')
  @HttpCode(200)
  @ApiOperation({ summary: 'Respaldo de una nota crédito tal como la registró el POS' })
  respaldarNotaCredito(@Query() query: unknown, @Body() cuerpo: unknown): Promise<{ ok: true }> {
    return this.respaldos.notaCredito(entradaLaravel(query, cuerpo));
  }
}
