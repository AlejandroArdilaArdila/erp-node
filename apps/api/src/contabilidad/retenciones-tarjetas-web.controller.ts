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
import { RetencionesTarjetasService } from '@erp/domain/contabilidad';
import { MAX_BYTES_SUBIDA } from '@erp/domain/documentos';
import { archivoDocumento } from '../comun/archivo-documento.js';

const GESTIONAR = 'integros.retencionesrecibidas.gestionar';
const SUBIDA = FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_SUBIDA, files: 1 } });

type Subido = { originalname: string; buffer: Buffer; size: number } | undefined;

/**
 * Retenciones de tarjetas (api_retencionestarjetas de integros, opcional con
 * INTEGROS_RET_TARJETAS): redes o bancos y cargue de sus liquidaciones. Ver con
 * integros.retencionesrecibidas.leer; configurar redes, cargar y anular con
 * integros.retencionesrecibidas.gestionar.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/retenciones/tarjetas')
@UseGuards(SesionWebGuard)
@PermisoWeb('integros.retencionesrecibidas.leer')
export class RetencionesTarjetasWebController {
  constructor(private readonly tarjetas: RetencionesTarjetasService) {}

  @Get('redes')
  @ApiOperation({ summary: 'Redes o bancos con el saldo de su cuenta puente' })
  redes(@UsuarioActual() a: UsuarioAutenticado) {
    return this.tarjetas.redes(a);
  }

  @Get('bancos')
  @ApiOperation({ summary: 'Cuentas bancarias y cajas abiertas con su cuenta contable' })
  bancos(@UsuarioActual() a: UsuarioAutenticado) {
    return this.tarjetas.bancos(a);
  }

  @Post('redes')
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Crear una red o banco' })
  @ApiResponse({ status: 400, description: '{ error } datos o cuentas no válidos' })
  crearRed(@UsuarioActual() a: UsuarioAutenticado, @Body() body: unknown) {
    return this.tarjetas.guardarRed(a, null, body);
  }

  @Put('redes/:id')
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Modificar una red o banco' })
  guardarRed(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: unknown,
  ) {
    return this.tarjetas.guardarRed(a, id, body);
  }

  @Delete('redes/:id')
  @PermisoWeb(GESTIONAR)
  @ApiOperation({ summary: 'Eliminar una red sin cargues (con cargues se desactiva)' })
  eliminarRed(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.tarjetas.eliminarRed(a, id);
  }

  @Post('leer')
  @PermisoWeb(GESTIONAR)
  @UseInterceptors(SUBIDA)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Columnas, primeras filas y mapeo sugerido ("archivo", idRed)' })
  leer(
    @UsuarioActual() a: UsuarioAutenticado,
    @Body() cuerpo: Record<string, unknown> | undefined,
    @UploadedFile() archivo: Subido,
  ) {
    return this.tarjetas.leerLiquidacion(a, cuerpo, archivo);
  }

  @Post('revisar')
  @PermisoWeb(GESTIONAR)
  @UseInterceptors(SUBIDA)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Revisar la liquidación con el mapeo ("archivo", idRed, mapeo JSON); confirmar=1 genera las notas, forzar=1 aunque parezca repetida',
  })
  @ApiResponse({
    status: 409,
    description: '{ error, repetido } parece ya cargada; o periodo cerrado',
  })
  revisar(
    @UsuarioActual() a: UsuarioAutenticado,
    @Body() cuerpo: Record<string, unknown> | undefined,
    @UploadedFile() archivo: Subido,
  ) {
    return this.tarjetas.revisar(a, cuerpo, archivo);
  }

  @Post('pendientes')
  @PermisoWeb(GESTIONAR)
  @UseInterceptors(SUBIDA)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Guardar una liquidación para registrarla a mano ("archivo", idRed, fechas, nota)',
  })
  pendiente(
    @UsuarioActual() a: UsuarioAutenticado,
    @Body() cuerpo: unknown,
    @UploadedFile() archivo: Subido,
  ) {
    return this.tarjetas.pendiente(a, cuerpo, archivo);
  }

  @Get('cargues')
  @ApiOperation({ summary: 'Liquidaciones cargadas del año (?anio)' })
  cargues(@UsuarioActual() a: UsuarioAutenticado, @Query('anio') anio?: string) {
    return this.tarjetas.cargues(a, anio);
  }

  @Get('cargues/:id/archivo')
  @ApiOperation({ summary: 'Descargar el archivo de la liquidación (?ver=1 en línea)' })
  async archivo(
    @UsuarioActual() a: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('ver') ver?: string,
  ): Promise<StreamableFile> {
    return archivoDocumento(await this.tarjetas.abrirArchivo(a, id), ver);
  }

  @Post('cargues/:id/anular')
  @PermisoWeb(GESTIONAR)
  @HttpCode(204)
  @ApiOperation({ summary: 'Anular el cargue: anula sus notas o descarta la pendiente' })
  anular(@UsuarioActual() a: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.tarjetas.anular(a, id);
  }
}
