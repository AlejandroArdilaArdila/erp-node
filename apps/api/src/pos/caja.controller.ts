import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { AperturasCajaService, type CajaHoyLegado, CierreCajaService } from '@erp/domain/pos';
import { ProductosService } from '@erp/domain/productos';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';
import type { Response } from 'express';

/**
 * Apertura y cierre de caja del POS. Mantiene las URLs de apipos
 * (AperturaCierreController); todas requieren DOLAPIKEY.
 */
@ApiTags('AperturaCierre')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos/cashcontrol')
@UseGuards(ApiKeyGuard)
export class CajaController {
  constructor(
    private readonly aperturas: AperturasCajaService,
    private readonly cierres: CierreCajaService,
    private readonly productos: ProductosService,
  ) {}

  /** Portado de AperturaCierreController@cajasHoy (apipos). */
  @Post('cajasHoy')
  @HttpCode(200)
  @ApiOperation({ summary: 'Aperturas de caja de hoy del usuario' })
  @ApiBody({ schema: { example: { fk_user: 1 } } })
  @ApiResponse({ status: 200, description: 'Listado de aperturas de hoy' })
  @ApiResponse({ status: 400, description: '{ error: "El campo fk_user es requerido" }' })
  @ApiResponse({ status: 403, description: 'fk_user no es el usuario de la DOLAPIKEY' })
  cajasHoy(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
  ): Promise<CajaHoyLegado[]> {
    return this.aperturas.cajasHoy(entradaLaravel(query, cuerpo), usuario);
  }

  /** Portado de AperturaCierreController@movimientos (apipos). */
  @Post('movimientos')
  @HttpCode(200)
  @ApiOperation({ summary: 'Entradas y salidas de efectivo de una caja y/o de un usuario' })
  @ApiBody({ schema: { example: { fk_caja_local: 'CAJA-LOCAL-001', byUser: 1, cerrado: true } } })
  @ApiResponse({ status: 200, description: '{ fk_caja_local, total, movimientos }' })
  @ApiResponse({ status: 400, description: '{ error: "Se requiere fk_caja_local o byUser" }' })
  @ApiResponse({
    status: 404,
    description: '{ error: "No se encontró la caja con ref_local: ..." }',
  })
  async movimientos(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    const resultado = await this.aperturas.movimientos(
      entradaLaravel(query, cuerpo),
      usuario,
      (ids) => this.productos.etiquetasPorIds(ids),
    );
    // json_encode de PHP: orden de las claves y números de metodos_pago como en apipos.
    responderJsonPhp(res, resultado);
  }

  /** Portado de AperturaCierreController@getCierreCaja (apipos), con sumas exactas. */
  @Post('getCierreCaja')
  @HttpCode(200)
  @ApiOperation({ summary: 'Datos para el cuadre de la caja abierta del usuario' })
  @ApiBody({ schema: { example: { idTerminal: 1, device: 'DEVICE-01' } } })
  @ApiResponse({ status: 200, description: 'Totales de ventas, medios de pago y movimientos' })
  @ApiResponse({ status: 403, description: '{ error: "NO SE ENCONTRÓ APERTURA DE CAJA ACTIVA" }' })
  async getCierreCaja(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(res, await this.cierres.cierre(entradaLaravel(query, cuerpo), usuario));
  }
}
