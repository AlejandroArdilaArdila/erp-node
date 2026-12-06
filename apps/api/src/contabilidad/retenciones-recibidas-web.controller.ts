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
import { RetencionesRecibidasService } from '@erp/domain/contabilidad';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';
import { archivoDocumento } from '../comun/archivo-documento.js';

type Subido = { originalname: string; buffer: Buffer; size: number } | undefined;

/**
 * Retenciones que me practicaron (reemplaza la conciliación y los certificados de
 * api_retencionesrecibidas de integros). Ver con integros.retencionesrecibidas.leer; certificados y
 * estados con integros.retencionesrecibidas.gestionar.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/retenciones')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.retencionesrecibidas.leer')
export class RetencionesRecibidasWebController {
  constructor(private readonly retenciones: RetencionesRecibidasService) {}

  @Get()
  @ApiOperation({ summary: 'Años con retenciones y periodicidad de IVA e ICA' })
  inicio(@UsuarioActual() a: UsuarioAutenticado) {
    return this.retenciones.inicio(a);
  }

  @Get('conciliacion')
  @ApiOperation({ summary: 'Registrado contra certificado (?anio, agrupar periodo|anio, tipo)' })
  @ApiResponse({ status: 400, description: '{ error } consulta inválida' })
  conciliacion(@UsuarioActual() a: UsuarioAutenticado, @Query() q: Record<string, string>) {
    return this.retenciones.conciliacion(a, q);
  }

  @Get('detalle')
  @ApiOperation({ summary: 'Movimientos y certificados de una fila de la conciliación' })
  detalle(@UsuarioActual() a: UsuarioAutenticado, @Query() q: Record<string, string>) {
    return this.retenciones.detalle(a, q);
  }

  @Get('certificados')
  @ApiOperation({ summary: 'Certificados recibidos del año (?anio)' })
  certificados(@UsuarioActual() a: UsuarioAutenticado, @Query() q: Record<string, string>) {
    return this.retenciones.certificados(a, q);
  }

  @Get('terceros')
  @ApiOperation({ summary: 'Agentes retenedores por nombre o NIT (2+ caracteres)' })
  terceros(@Query('q') q: string | undefined) {
    return this.retenciones.buscarTerceros(q);
  }

  @Get('ciudades')
  @ApiOperation({ summary: 'Municipios por nombre (2+ caracteres)' })
  ciudades(@Query('q') q: string | undefined) {
    return this.retenciones.buscarCiudades(q);
  }

  @Get('certificados/:id/soporte')
  @ApiOperation({ summary: 'Descargar el soporte del certificado (?ver=1 en línea)' })
  async soporte(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.retenciones.abrirSoporte(a, id), ver);
  }

  @Post('certificados')
  @PermisoWeb('integros.retencionesrecibidas.gestionar')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Registrar un certificado (campos y soporte opcional "archivo")' })
  @ApiResponse({ status: 400, description: '{ error } datos inválidos' })
  crear(
    @UsuarioActual() a: UsuarioAutenticado,
    @Body() cuerpo: unknown,
    @UploadedFile() archivo: Subido,
  ) {
    return this.retenciones.guardarCertificado(a, null, cuerpo, archivo);
  }

  @Put('certificados/:id')
  @PermisoWeb('integros.retencionesrecibidas.gestionar')
  @UseInterceptors(FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Editar un certificado (el soporte nuevo reemplaza al anterior)' })
  guardar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
    @UploadedFile() archivo: Subido,
  ) {
    return this.retenciones.guardarCertificado(a, id, cuerpo, archivo);
  }

  @Delete('certificados/:id')
  @PermisoWeb('integros.retencionesrecibidas.gestionar')
  @HttpCode(204)
  @ApiOperation({ summary: 'Eliminar un certificado y su soporte' })
  eliminar(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.retenciones.eliminarCertificado(a, id);
  }

  @Put('estado')
  @PermisoWeb('integros.retencionesrecibidas.gestionar')
  @HttpCode(204)
  @ApiOperation({ summary: 'Estado manual de una fila de la conciliación ("" lo quita)' })
  estado(@UsuarioActual() a: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.retenciones.marcarEstado(a, cuerpo);
  }
}
