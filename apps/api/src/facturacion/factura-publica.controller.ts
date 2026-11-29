import { Controller, Get, Param, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';
import { DocumentoDianService } from '@erp/domain/facturacion';

/**
 * GET /api/f/{token}: link público del PDF de una factura (sin DOLAPIKEY), el
 * que se manda al cliente por correo o WhatsApp. Portado de
 * FacturaPublicaController@ver (apipos). El token es aleatorio (40 caracteres).
 */
@ApiExcludeController()
@Controller('f')
export class FacturaPublicaController {
  constructor(private readonly documentos: DocumentoDianService) {}

  @Get(':token')
  async ver(@Param('token') token: string, @Res() res: Response): Promise<void> {
    const idFactura = await this.documentos.facturaDeToken(token);
    if (idFactura === null) {
      res
        .status(404)
        .type('text/plain; charset=UTF-8')
        .send('El enlace de la factura no es válido.');
      return;
    }
    const pdf = await this.documentos.pdf(idFactura);
    res
      .status(200)
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${pdf.nombreArchivo}"`,
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow',
      })
      .send(pdf.contenido);
  }
}
