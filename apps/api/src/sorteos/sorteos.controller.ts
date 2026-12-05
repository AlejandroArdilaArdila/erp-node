import { Body, Controller, Get, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { ApiKeyGuard } from '@erp/domain/auth';
import { BoletosService, SorteosService } from '@erp/domain/sorteos';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';
import type { Response } from 'express';

/** Sorteos del POS. Mantiene las URLs de apipos. */
@ApiTags('Sorteos')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos/sorteos')
@UseGuards(ApiKeyGuard)
export class SorteosController {
  constructor(
    private readonly sorteos: SorteosService,
    private readonly boletos: BoletosService,
  ) {}

  /**
   * Portado de SorteosController@getSorteos (apipos), rama GET. La rama POST
   * (listado paginado para la grilla) no aplica: la ruta de apipos es solo GET.
   */
  @Get('getSorteos')
  @ApiOperation({ summary: 'Sorteos activos vigentes hoy y proximos, para el POS' })
  @ApiResponse({ status: 200, description: '{ vigentes: [...], proximos: [...] }' })
  async vigentesYProximos(@Res() res: Response): Promise<void> {
    // fk_clientes y fk_productos son JSON de la base: se escriben como json_encode de PHP.
    responderJsonPhp(res, await this.sorteos.vigentesYProximos());
  }

  /** Portado de SorteosController@insertarBoletosDirectoPos (apipos). */
  @Post('insertarBoletosDirecto')
  @ApiOperation({
    summary: 'Inserta los boletos de sorteo generados en una venta (todos o ninguno)',
  })
  @ApiResponse({
    status: 200,
    description: '{ status: 0, message, boletos } o { status: 1, message }',
  })
  @ApiResponse({ status: 409, description: '{ error } por códigos duplicados' })
  async insertarBoletosDirecto(
    @Query() q: unknown,
    @Body() c: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const r = await this.boletos.insertarDirecto(entradaLaravel(q, c));
    res.status(r.status).json(r.cuerpo);
  }
}
