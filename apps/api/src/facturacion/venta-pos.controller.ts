import { Body, Controller, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ApiKeyGuard } from '@erp/domain/auth';
import { VentaPosService } from '@erp/domain/facturacion';
import { entradaLaravel, responderJsonPhp } from '@erp/shared';

/** Venta del POS. Mantiene la URL de apipos (FacturacionController). */
@ApiTags('Facturacion')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos')
@UseGuards(ApiKeyGuard)
export class VentaPosController {
  constructor(private readonly ventas: VentaPosService) {}

  /** Portado de FacturacionController@validarFacturaPos (apipos). */
  @Post('pos/ticket/payment')
  @ApiOperation({ summary: 'Crea, actualiza o valida la venta POS (sp_pos_validar_factura_pos)' })
  @ApiResponse({ status: 200, description: 'Venta registrada: el JSON del procedimiento' })
  @ApiResponse({ status: 400, description: 'AUTH_ERROR: el procedimiento rechazó la venta' })
  @ApiResponse({ status: 401, description: 'REQUIRED_FIELD: falta un campo obligatorio' })
  @ApiResponse({ status: 406, description: 'FACTURAS_VENCIDAS' })
  @ApiResponse({ status: 407, description: 'CUPO_EXCEDIDO' })
  @ApiResponse({ status: 409, description: 'DUPLICATE_NUMBERING o REJECTED' })
  async validar(
    @Query() query: unknown,
    @Body() cuerpo: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const { status, cuerpo: respuesta } = await this.ventas.validar(entradaLaravel(query, cuerpo));
    responderJsonPhp(res, respuesta, status);
  }
}
