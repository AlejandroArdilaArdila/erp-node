import { Body, Controller, Get, HttpCode, Post, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  MAX_FILAS_PDF,
  type OpcionesInformes,
  OpcionesInformesService,
  PdfInformesService,
} from '@erp/domain/informes';

/**
 * Comunes de los informes web, con cualquier permiso de informes: las listas de sus parámetros
 * (usuarios, categorías, centros de costo; las pantallas de categorías y usuarios piden otros
 * permisos) y el PDF de la grilla.
 */
@ApiTags('Web: informes')
@Controller('web/informes')
@UseGuards(SesionWebGuard)
export class InformesOpcionesWebController {
  constructor(
    private readonly opciones: OpcionesInformesService,
    private readonly pdfs: PdfInformesService,
  ) {}

  @Get('opciones')
  @PermisoWeb('informes.informes')
  @ApiOperation({ summary: 'Opciones de los parámetros de los informes' })
  @ApiResponse({
    status: 200,
    description:
      '{ usuarios, categoriasProducto, categoriasProveedor, centrosCosto: [{ id, texto }], centroCostoActivo }',
  })
  consultar(@UsuarioActual() actor: UsuarioAutenticado): Promise<OpcionesInformes> {
    return this.opciones.opciones(actor.entity);
  }

  @Post('pdf')
  @HttpCode(200)
  @PermisoWeb('informes.informes')
  @ApiOperation({
    summary: 'PDF de la grilla de un informe (application/pdf)',
    description: `El navegador manda lo que muestra: columnas visibles, valores formateados, filas filtradas (hasta ${MAX_FILAS_PDF}) y totales.`,
  })
  @ApiBody({
    schema: {
      example: {
        nombre: 'informe-ventas-resumen',
        titulo: 'Resumen de ventas',
        condiciones: ['Desde: 01/12/2026', 'Hasta: 08/12/2026'],
        columnas: [
          { titulo: 'Mes', alinea: 'izquierda', ancho: 140 },
          { titulo: 'Total', alinea: 'derecha', ancho: 160 },
        ],
        filas: [['Noviembre', '$ 11.129.326']],
        totales: [{ titulo: 'Total', valor: '$ 11.129.326' }],
        totalFilas: 1,
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error: "PDF inválido (…)." }' })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<StreamableFile> {
    const r = await this.pdfs.pdf(cuerpo, actor.login);
    return new StreamableFile(r.contenido, {
      type: 'application/pdf',
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(r.nombre)}`,
    });
  }
}
