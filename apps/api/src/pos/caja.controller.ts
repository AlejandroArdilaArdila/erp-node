import { Body, Controller, HttpCode, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, DirectorioUsuariosService } from '@erp/domain/auth';
import { AperturasCajaService, type CajaHoyLegado } from '@erp/domain/pos';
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
    private readonly directorio: DirectorioUsuariosService,
    private readonly productos: ProductosService,
  ) {}

  /** Portado de AperturaCierreController@cajasHoy (apipos). */
  @Post('cajasHoy')
  @HttpCode(200)
  @ApiOperation({ summary: 'Aperturas de caja de hoy del usuario' })
  @ApiBody({ schema: { example: { fk_user: 1 } } })
  @ApiResponse({ status: 200, description: 'Listado de aperturas de hoy' })
  @ApiResponse({ status: 400, description: '{ error: "El campo fk_user es requerido" }' })
  cajasHoy(@Query() query: unknown, @Body() cuerpo: unknown): Promise<CajaHoyLegado[]> {
    return this.aperturas.cajasHoy(entradaLaravel(query, cuerpo), (id) =>
      this.directorio.dispositivosDeUsuario(id),
    );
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
    @Res() res: Response,
  ): Promise<void> {
    const resultado = await this.aperturas.movimientos(entradaLaravel(query, cuerpo), (ids) =>
      this.productos.etiquetasPorIds(ids),
    );
    // json_encode de PHP: orden de las claves y números de metodos_pago como en apipos.
    responderJsonPhp(res, resultado);
  }
}
