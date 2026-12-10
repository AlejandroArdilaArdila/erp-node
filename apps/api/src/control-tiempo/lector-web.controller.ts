import {
  Body,
  Controller,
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
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { LectorService } from '@erp/domain/control-tiempo';

/** Permisos de integrostime: dispositivo->read (ver) y dispositivo->write (administrar). */
const LEER = 'integrostime.dispositivo.read';
const ESCRIBIR = 'integrostime.dispositivo.write';
/** Una foto de rostro (se reduce antes de guardarla). */
const MAX_FOTO = 15 * 1024 * 1024;
/** El .zip de fotos por lote. */
const MAX_ZIP = 100 * 1024 * 1024;

type Archivo = { buffer: Buffer } | undefined;

/**
 * Control de tiempo · Lector biométrico (reemplaza custom/integrostime/dispositivo_list.php,
 * dispositivo_comandos_list.php y dispositivo_list_ajax.php). Solo deja comandos en la cola: el
 * agente local los lleva al lector (sus rutas siguen en la API REST del ERP actual).
 */
@ApiTags('Web: control de tiempo')
@Controller('web/control-tiempo/lector')
@UseGuards(SesionWebGuard)
export class LectorWebController {
  constructor(private readonly lector: LectorService) {}

  @Get('empleados')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Empleados activos con su estado en el lector (sin el PIN)' })
  empleados(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.lector.listado(actor.entity);
  }

  @Get('empleados/:id/foto')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Foto de rostro guardada del empleado (JPEG)' })
  @ApiResponse({ status: 404, description: '{ error: "Este empleado no tiene foto." }' })
  async foto(@Param('id', ParseIntPipe) id: number): Promise<StreamableFile> {
    return new StreamableFile(await this.lector.foto(id), {
      type: 'image/jpeg',
      disposition: 'inline',
    });
  }

  @Get('empleados/:id/historial')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Marcaciones e intentos del empleado ese día (?fecha=Y-m-d, hoy)' })
  historial(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('fecha') fecha?: string,
  ) {
    return this.lector.historial(id, fecha, actor.entity);
  }

  @Get('comandos')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Comandos recientes de la cola del lector (?limite=30, hasta 500)' })
  comandos(@Query('limite') limite?: string) {
    return this.lector.comandos(Number(limite ?? 30));
  }

  @Get('comandos/:id')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Estado de un comando (para esperar la respuesta del agente)' })
  @ApiResponse({ status: 404, description: '{ error: "Comando no encontrado" }' })
  comando(@Param('id', ParseIntPipe) id: number) {
    return this.lector.comando(id);
  }

  @Post('empleados/:id/vincular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Asigna el Nro Empleado del lector (vacío: el siguiente libre)' })
  @ApiBody({ schema: { example: { numero: '' } } })
  @ApiResponse({
    status: 400,
    description: `{ error: "El número '12' ya está asignado a otro empleado." }`,
  })
  vincular(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.lector.vincular(actor, id, cuerpo);
  }

  @Put('empleados/:id/acceso')
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Cambia el PIN o el permiso de administrador y sincroniza' })
  @ApiBody({ schema: { example: { pin: '1234', esAdmin: false } } })
  acceso(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.lector.acceso(actor, id, cuerpo);
  }

  @Post('empleados/:id/sincronizar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Encola la sincronización del empleado con el lector' })
  sincronizar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.lector.sincronizar(actor, id);
  }

  @Post('sincronizar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Vincula y encola la sincronización de varios empleados' })
  @ApiBody({ schema: { example: { ids: [3, 4] } } })
  sincronizarVarios(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.lector.sincronizarVarios(actor, cuerpo);
  }

  @Post('empleados/:id/huella')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Encola el enrolamiento de una huella (dedo 1–10)' })
  @ApiBody({ schema: { example: { dedo: 1, segundos: 30 } } })
  huella(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.lector.huella(actor, id, cuerpo);
  }

  @Post('empleados/:id/rostro')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @UseInterceptors(FileInterceptor('foto', { limits: { fileSize: MAX_FOTO, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Sube la foto de rostro (campo "foto") y encola su enrolamiento' })
  rostro(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @UploadedFile() foto: Archivo,
  ) {
    return this.lector.rostro(actor, id, foto?.buffer);
  }

  @Post('fotos-lote')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @UseInterceptors(FileInterceptor('zip', { limits: { fileSize: MAX_ZIP, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Fotos por lote: .zip (campo "zip") con 123.jpg por Nro Empleado' })
  fotosLote(@UsuarioActual() actor: UsuarioAutenticado, @UploadedFile() zip: Archivo) {
    return this.lector.fotosLote(actor, zip?.buffer);
  }

  @Post('empleados/:id/desvincular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Desvincula del lector (encola el borrado si ya está en el lector)' })
  desvincular(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.lector.desvincular(actor, id);
  }
}
