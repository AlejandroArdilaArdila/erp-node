import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { PucImportacionService, PucService } from '@erp/domain/contabilidad';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type Subido = { originalname: string; buffer: Buffer; size: number } | undefined;

const hoy = () => new Date().toLocaleDateString('sv').replace(/-/g, '');

/**
 * Plan de cuentas (PUC) en la aplicación web: reemplaza puc_conf.php (también su plantilla, la
 * exportación y la importación desde Excel). Permiso integros.configuracion.write (el del menú de
 * integros); eliminar: integros.puc.delete.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/puc')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.configuracion.write')
export class PucWebController {
  constructor(
    private readonly puc: PucService,
    private readonly importacion: PucImportacionService,
  ) {}

  private static excel(contenido: Buffer, nombre: string): StreamableFile {
    return new StreamableFile(contenido, {
      type: XLSX,
      disposition: `attachment; filename="${nombre}"`,
      length: contenido.length,
    });
  }

  @Get('plantilla')
  @ApiOperation({ summary: 'Plantilla de Excel para importar (modo=completo|auxiliares)' })
  plantilla(@Query('modo') modo: string | undefined): StreamableFile {
    return PucWebController.excel(
      this.importacion.plantilla(modo),
      modo === 'auxiliares' ? 'Plantilla PUC auxiliares.xlsx' : `PlantillaPUC_${hoy()}.xlsx`,
    );
  }

  @Get('exportacion')
  @ApiOperation({ summary: 'El PUC completo en Excel' })
  async exportacion(): Promise<StreamableFile> {
    return PucWebController.excel(await this.importacion.exportar(), `PUC_Completo_${hoy()}.xlsx`);
  }

  @Post('importacion/revision')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Revisar el Excel a importar ("archivo" y "modo"), sin guardar' })
  @ApiResponse({ status: 400, description: '{ error } archivo ilegible o columnas equivocadas' })
  revisar(@Body() cuerpo: Record<string, unknown> | undefined, @UploadedFile() archivo: Subido) {
    return this.importacion.revisar(archivo, cuerpo?.modo);
  }

  @Post('importacion')
  @HttpCode(200)
  @ApiOperation({ summary: 'Importar los auxiliares revisados (con los padres a crear)' })
  @ApiResponse({ status: 400, description: '{ error } datos o padres no válidos' })
  importar(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.importacion.importar(a, cuerpo);
  }

  @Post('importacion/reemplazo')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Reemplazar todo el plan con la plantilla de 15 columnas ("archivo", confirmar=1)',
  })
  @ApiResponse({ status: 400, description: '{ error } filas con errores o sin confirmar' })
  @ApiResponse({ status: 409, description: '{ error } faltan cuentas que usa el sistema' })
  reemplazar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Body() cuerpo: Record<string, unknown> | undefined,
    @UploadedFile() archivo: Subido,
  ) {
    return this.importacion.reemplazar(a, archivo, cuerpo?.confirmar);
  }

  @Post('consulta')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cuentas (paginadas, filtradas y ordenadas)' })
  @ApiResponse({ status: 400, description: '{ error } consulta inválida' })
  consulta(@Body() cuerpo: unknown) {
    return this.puc.consultar(cuerpo);
  }

  @Get('catalogos')
  @ApiOperation({ summary: 'Tipos de cuenta, grupos y clasificaciones' })
  catalogos() {
    return this.puc.catalogos();
  }

  @Get('padre')
  @ApiOperation({ summary: 'Cuenta padre que tendría un código' })
  padre(@Query('codigo') codigo: string | undefined) {
    return this.puc.padre(codigo);
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Terceros por nombre o NIT (2+ caracteres)' })
  terceros(@Query('q') q: string | undefined) {
    return this.puc.buscarTerceros(q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Ficha de la cuenta con sus usos' })
  @ApiResponse({ status: 404, description: '{ error } no existe' })
  ficha(@Param('id', ParseIntPipe) id: number) {
    return this.puc.ficha(id);
  }

  @Post()
  @ApiOperation({ summary: 'Crear una cuenta' })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos o falta el padre' })
  @ApiResponse({ status: 409, description: '{ error } código repetido' })
  crear(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.puc.crear(a, cuerpo);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Editar una cuenta' })
  @ApiResponse({ status: 409, description: '{ error } código repetido o en uso' })
  editar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.puc.editar(a, id, cuerpo);
  }

  @Put(':id/estado')
  @ApiOperation({ summary: 'Activar o inactivar ({ activa: boolean })' })
  estado(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: { activa?: unknown } | undefined,
  ) {
    return this.puc.cambiarEstado(a, id, cuerpo?.activa);
  }

  @Delete(':id')
  @HttpCode(204)
  @PermisoWeb('integros.puc.delete')
  @ApiOperation({ summary: 'Eliminar una cuenta sin usos' })
  @ApiResponse({ status: 409, description: '{ error, usos } en uso: se puede inactivar' })
  async eliminar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    await this.puc.eliminar(a, id);
  }
}
