import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiKeyGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { BoldService } from '@erp/domain/pagos';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';

/** Cobros Bold del POS. Mantiene las URLs de apipos (BoldController). */
@ApiTags('Bold')
@Controller()
export class BoldController {
  constructor(private readonly bold: BoldService) {}

  /** Portado de BoldController@crearQr (apipos). */
  @Post('api.php/integrospos/bold/qr')
  @HttpCode(201)
  @UseGuards(ApiKeyGuard)
  @ApiSecurity('DolApiKey')
  @ApiOperation({ summary: 'QR Bre-B (o link de pagos de respaldo) por el valor de la venta' })
  async qr(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    const datos = entradaLaravel(q, c);
    const r = this.bold.validar(datos) ?? (await this.bold.crearQr(datos, usuario.id));
    responderJsonPhp(res, r.cuerpo, r.status);
  }

  /** Portado de BoldController@cobrarDatafono (apipos). */
  @Post('api.php/integrospos/bold/datafono')
  @HttpCode(201)
  @UseGuards(ApiKeyGuard)
  @ApiSecurity('DolApiKey')
  @ApiOperation({ summary: 'Envía el cobro al datáfono Bold de la sucursal' })
  async datafono(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    const datos = entradaLaravel(q, c);
    const r = this.bold.validar(datos) ?? (await this.bold.cobrarDatafono(datos, usuario.id));
    responderJsonPhp(res, r.cuerpo, r.status);
  }

  /** Portado de BoldController@estado (apipos). */
  @Get('api.php/integrospos/bold/transaccion/:referencia')
  @UseGuards(ApiKeyGuard)
  @ApiSecurity('DolApiKey')
  @ApiOperation({ summary: 'Estado de un cobro Bold por referencia' })
  async estado(@Param('referencia') referencia: string, @Res() res: Response): Promise<void> {
    const r = await this.bold.estado(referencia);
    responderJsonPhp(res, r.cuerpo, r.status);
  }

  /** Portado de BoldController@webhook (apipos): sin DOLAPIKEY, lo valida la firma x-bold-signature. */
  @Post('bold/webhook')
  @HttpCode(200)
  @ApiExcludeEndpoint()
  async webhook(
    @Body() cuerpo: unknown,
    @Headers('x-bold-signature') firma: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const r = await this.bold.webhook(typeof cuerpo === 'string' ? cuerpo : '', firma);
    responderJsonPhp(res, r.cuerpo, r.status);
  }
}
