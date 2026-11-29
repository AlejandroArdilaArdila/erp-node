import { Body, Controller, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard, DirectorioUsuariosService } from '@erp/domain/auth';
import { AperturasCajaService, type CajaHoyLegado } from '@erp/domain/pos';
import { entradaLaravel } from '@erp/shared';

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
}
