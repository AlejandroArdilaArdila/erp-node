import { Body, Controller, HttpCode, Post, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { type ArchivoGenerado } from '@erp/domain/contabilidad';
import { ExportacionesNominaService } from '@erp/domain/nomina';

/** Consultar liquidaciones (modNomina: liquidador read). El PHP no pedía permisos. */
const LEER = 'nomina.liquidador.read';

/**
 * Exportaciones del listado / consulta de nómina (reemplaza exportXlsx, exportPdf,
 * exportZipNominas y exportMergeNominas de custom/nomina/class/api_nomina.class.php).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/exportaciones')
@UseGuards(SesionWebGuard)
@PermisoWeb(LEER)
export class NominaExportacionesWebController {
  constructor(private readonly exportaciones: ExportacionesNominaService) {}

  /** Archivo para descargar con su nombre. */
  private descarga(a: ArchivoGenerado): StreamableFile {
    return new StreamableFile(a.contenido, {
      type: a.tipo,
      disposition: `attachment; filename="${a.nombre}"`,
      length: a.contenido.length,
    });
  }

  @Post('xlsx')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Excel del detalle de una liquidación (exportXlsx): una fila por empleado y TOTALES',
  })
  @ApiBody({ schema: { example: { idNomina: 12 } } })
  @ApiResponse({ status: 413, description: 'Más de 4500 filas' })
  async xlsx(@Body() cuerpo: unknown): Promise<StreamableFile> {
    return this.descarga(await this.exportaciones.xlsx(cuerpo));
  }

  @Post('pdf')
  @HttpCode(200)
  @ApiOperation({
    summary: 'PDF del listado de una liquidación (exportPdf / getPdfListPayRoll)',
  })
  @ApiBody({ schema: { example: { idNomina: 12 } } })
  async pdf(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<StreamableFile> {
    return this.descarga(await this.exportaciones.pdf(actor, cuerpo));
  }

  @Post('zip')
  @HttpCode(200)
  @ApiOperation({ summary: 'ZIP con el PDF de cada liquidación (exportZipNominas)' })
  @ApiBody({ schema: { example: { ids: [12, 13] } } })
  async zip(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<StreamableFile> {
    return this.descarga(await this.exportaciones.zip(actor, cuerpo));
  }

  @Post('pdf-combinado')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Un solo PDF con varias liquidaciones, cada una desde página nueva (exportMergeNominas)',
  })
  @ApiBody({ schema: { example: { ids: [12, 13] } } })
  async combinado(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<StreamableFile> {
    return this.descarga(await this.exportaciones.combinado(actor, cuerpo));
  }
}
