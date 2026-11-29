import { Controller, Get, HttpException, HttpStatus, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ImagenesPosService, tipoImagenDeQuery } from '@erp/domain/configuracion';
import { entradaLaravel } from '@erp/shared';

/**
 * Imágenes configuradas del POS. Pública (sin DOLAPIKEY), como en apipos:
 * el POS la pide antes del login para pintar el logo y el fondo.
 */
@ApiTags('Imagenes')
@Controller('api.php/integrospos/imagepath')
export class ImagenesController {
  constructor(private readonly imagenes: ImagenesPosService) {}

  /**
   * Portado de ImagenesController@getImagePath (apipos).
   *
   * Diferencia con apipos: el Content-Type sale de la extensión del archivo
   * (Express); Symfony lo deduce del contenido. Solo cambia si la extensión
   * no corresponde al formato real de la imagen.
   */
  @Get('getImagePath')
  @ApiOperation({
    summary:
      'Sirve directamente la imagen configurada (logo, fondo de login o encabezado de tirilla)',
  })
  @ApiQuery({
    name: 'tipo',
    required: true,
    enum: [1, 2, 3],
    description: '1 = logo, 2 = fondo del login, 3 = encabezado de la tirilla impresa',
  })
  @ApiResponse({ status: 200, description: 'Contenido binario de la imagen' })
  @ApiResponse({ status: 400, description: 'Parámetro "tipo" no especificado o inválido' })
  @ApiResponse({ status: 404, description: 'Archivo no configurado o no encontrado en disco' })
  async getImagePath(@Query() query: unknown, @Res() res: Response): Promise<void> {
    const tipo = tipoImagenDeQuery(entradaLaravel(query, {}).tipo);
    const { ruta, nombre } = await this.imagenes.resolver(tipo);

    // PHP manda el nombre tal cual en bytes UTF-8; Node solo acepta latin1 en
    // los headers, así que se pasan los mismos bytes como latin1.
    const disposicion = Buffer.from(`inline; filename="${nombre}"`, 'utf8').toString('latin1');

    await new Promise<void>((resolve, reject) => {
      res.sendFile(
        ruta,
        { dotfiles: 'allow', cacheControl: false, headers: { 'Content-Disposition': disposicion } },
        (err) => (err ? reject(err) : resolve()),
      );
    }).catch((err: unknown) => {
      // El archivo desapareció entre la verificación y el envío.
      if (res.headersSent) throw err;
      throw new HttpException({ message: 'Archivo no encontrado.' }, HttpStatus.NOT_FOUND);
    });
  }
}
