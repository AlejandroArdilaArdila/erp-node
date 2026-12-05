import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  ApiKeyGuard,
  PermisosService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  DocumentoDianService,
  EnvioFacturaService,
  TransaccionesDianService,
} from '@erp/domain/facturacion';
import { entradaLaravel, phpEnteroDeEntrada, responderJsonPhp } from '@erp/shared';

/**
 * JSON DIAN de las facturas. Mantiene las URLs de apipos (FacturacionController).
 * Corrige apipos (S12): allá estas rutas eran públicas y escriben en la base;
 * aquí exigen DOLAPIKEY (la pantalla de documentos electrónicos del ERP ya la envía).
 */
@ApiTags('Facturacion')
@ApiSecurity('DolApiKey')
@Controller('api.php/integrospos/facturepos')
@UseGuards(ApiKeyGuard)
export class DianController {
  constructor(
    private readonly dian: TransaccionesDianService,
    private readonly documentos: DocumentoDianService,
    private readonly envios: EnvioFacturaService,
    private readonly permisos: PermisosService,
  ) {}

  /** Portado de FacturacionController@actualizarTransaccionDian (apipos). */
  @Get('dian/actualizarTransaccion/:idFactura')
  @ApiOperation({ summary: 'Arma de nuevo el JSON DIAN de la factura (0 = todas las pendientes)' })
  async actualizar(
    @Param('idFactura') idFactura: string,
    @Query() q: unknown,
    @Res() res: Response,
  ): Promise<void> {
    responderJsonPhp(
      res,
      await this.dian.actualizar({
        ...entradaLaravel(q, {}),
        idFactura: phpEnteroDeEntrada(idFactura),
      }),
    );
  }

  /** Portado de FacturacionController@validarDescripcionesJsonDian (apipos). */
  @Get(['dian/validarDescripciones', 'dian/validarDescripciones/:idFactura'])
  @ApiOperation({
    summary: 'Completa las descripciones vacías del JSON DIAN con el label del producto',
  })
  async validarDescripciones(
    @Param('idFactura') idFactura: string | undefined,
    @Query() q: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const entrada = entradaLaravel(q, {});
    const id =
      idFactura !== undefined
        ? phpEnteroDeEntrada(idFactura)
        : phpEnteroDeEntrada(entrada.idFactura ?? 0);
    responderJsonPhp(res, await this.dian.validarDescripciones(id));
  }

  /** Portado de FacturacionController@pdfDian (apipos): PDF en base64 y link público. */
  @Post('pdfDian')
  @HttpCode(200)
  @ApiOperation({ summary: 'PDF de la factura electrónica DIAN (base64) y su link público' })
  async pdfDian(@Query() q: unknown, @Body() c: unknown, @Res() res: Response): Promise<void> {
    responderJsonPhp(res, await this.documentos.generar(entradaLaravel(q, c)));
  }

  /**
   * Portado de FacturacionController@enviarFactura (apipos).
   * Corrige apipos (S13): exige el permiso de Dolibarr "Enviar facturas al
   * cliente" (integrospos enviarFactura/write, id 4000106) o ser administrador;
   * en apipos cualquier DOLAPIKEY enviaba correos y WhatsApp a cualquier destino.
   */
  @Post('enviarFactura')
  @HttpCode(200)
  @ApiOperation({ summary: 'Envía la factura al cliente por correo o WhatsApp Business' })
  @ApiResponse({ status: 403, description: 'Sin el permiso enviarFactura (S13)' })
  async enviarFactura(
    @Query() q: unknown,
    @Body() c: unknown,
    @UsuarioActual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ): Promise<void> {
    if (
      !usuario.admin &&
      !(await this.permisos.tieneDerecho(usuario.id, 'enviarFactura', 'write'))
    ) {
      responderJsonPhp(
        res,
        { success: false, error: 'No tiene permiso para enviar facturas.' },
        403,
      );
      return;
    }
    const r = await this.envios.enviar(entradaLaravel(q, c), usuario.id);
    responderJsonPhp(res, r.cuerpo, r.status);
  }
}
