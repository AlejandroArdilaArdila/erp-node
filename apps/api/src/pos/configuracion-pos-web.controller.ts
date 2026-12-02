import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Delete,
  Get,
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
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  ComisionesMetodoWebService,
  ConfiguracionPosWebService,
  ImagenesPosWebService,
  MAX_BYTES_IMAGEN_POS,
  type FormularioConfiguracionPos,
  type ResultadoConfiguracionPos,
} from '@erp/domain/pos';

/**
 * Configuración del POS de la aplicación web (reemplaza custom/integrospos/admin/pos.php y
 * backend/setPosConfig.php). Solo administradores, como en integros (lo revisa el servicio).
 */
@ApiTags('Web: configuración del POS')
@Controller('web/configuracion-pos')
@UseGuards(SesionWebGuard)
export class ConfiguracionPosWebController {
  constructor(
    private readonly configuracion: ConfiguracionPosWebService,
    private readonly imagenes: ImagenesPosWebService,
    private readonly comisiones: ComisionesMetodoWebService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Parámetros del POS con sus valores y opciones' })
  @ApiResponse({ status: 403, description: '{ error } no es administrador' })
  formulario(@UsuarioActual() actor: UsuarioAutenticado): Promise<FormularioConfiguracionPos> {
    return this.configuracion.formulario(actor);
  }

  @Get('clientes')
  @ApiOperation({
    summary: 'Buscar clientes para el cliente predeterminado (?q=nombre o documento)',
  })
  clientes(@UsuarioActual() actor: UsuarioAutenticado, @Query('q') q?: string) {
    return this.configuracion.buscarClientes(actor, q ?? '');
  }

  @Put()
  @ApiOperation({
    summary:
      'Guardar parámetros (solo los enviados). Audita (config_pos) y avisa a las cajas (ConfiguracionPOSCambiada)',
  })
  @ApiBody({ schema: { example: { valores: { VENTAS_SIN_STOCK: '1', ALTO_FILAS: '40' } } } })
  @ApiResponse({ status: 400, description: '{ error } valor inválido' })
  guardar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardar(actor, cuerpo);
  }

  @Get('facturacion')
  @ApiOperation({ summary: 'Interruptor y color del POS por tipo de facturación' })
  facturacion(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.configuracion.facturacion(actor);
  }

  @Put('facturacion')
  @ApiOperation({
    summary: 'Guardar el interruptor y el color de un tipo de facturación (avisa a las cajas)',
  })
  @ApiBody({
    schema: { example: { constante: 'FACTURA_POS', activo: true, color: '#1f3a93ff' } },
  })
  guardarFacturacion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardarFacturacion(actor, cuerpo);
  }

  // ── Imágenes POS ──

  @Get('imagenes')
  @ApiOperation({ summary: 'Logo, fondo del inicio de sesión y encabezado de la tirilla' })
  listarImagenes(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.imagenes.listar(actor);
  }

  @Get('imagenes/:tipo/archivo')
  @ApiOperation({ summary: 'La imagen actual (tipo: logo | home | otro)' })
  async verImagen(@UsuarioActual() actor: UsuarioAutenticado, @Param('tipo') tipo: string) {
    const r = await this.imagenes.abrir(actor, tipo);
    return new StreamableFile(createReadStream(r.ruta), { type: r.mime, disposition: 'inline' });
  }

  @Post('imagenes/:tipo')
  @UseInterceptors(
    FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_IMAGEN_POS, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Reemplazar una imagen (campo "archivo": PNG, JPG, GIF o WebP, hasta 10 MB)',
  })
  subirImagen(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('tipo') tipo: string,
    @UploadedFile() archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
  ) {
    return this.imagenes.subir(actor, tipo, archivo);
  }

  // ── Datáfono ──

  @Get('datafono')
  @ApiOperation({ summary: 'Configuración del datáfono (las claves no se devuelven)' })
  datafono(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.configuracion.datafono(actor);
  }

  @Put('datafono')
  @ApiOperation({ summary: 'Guardar el datáfono (clave vacía = no cambia); avisa a las cajas' })
  @ApiBody({ schema: { example: { valores: { INTEGROSPOS_DATAFONO_TIEMPO_VALIDACION: '60' } } } })
  guardarDatafono(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResultadoConfiguracionPos> {
    return this.configuracion.guardarDatafono(actor, cuerpo);
  }

  // ── Comisión por método de pago ──

  @Get('comisiones-metodo')
  @ApiOperation({ summary: 'Comisiones por método de pago, métodos con etiqueta POS y servicios' })
  comisionesMetodo(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.comisiones.pantalla(actor);
  }

  @Post('comisiones-metodo')
  @ApiOperation({ summary: 'Agregar una comisión (audita y avisa a las cajas)' })
  @ApiBody({
    schema: {
      example: {
        fkAccount: 9,
        fkProduct: 120,
        porcentaje: '2.5',
        montoFijo: '0',
        agregarAutomatico: true,
        pedirPin: false,
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error, campo } dato inválido o método repetido' })
  crearComision(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.comisiones.guardar(actor, null, cuerpo);
  }

  @Put('comisiones-metodo/:id')
  @ApiOperation({ summary: 'Editar una comisión' })
  @ApiResponse({ status: 404, description: '{ error } la comisión ya no existe' })
  editarComision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.comisiones.guardar(actor, id, cuerpo);
  }

  @Put('comisiones-metodo/:id/:campo')
  @ApiOperation({
    summary:
      'Activar, agregar automáticamente o pedir PIN (campo: activo | agregarAutomatico | pedirPin)',
  })
  @ApiBody({ schema: { example: { valor: true } } })
  siNoComision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('campo') campo: string,
    @Body() cuerpo: unknown,
  ) {
    return this.comisiones.cambiarSiNo(actor, id, campo, cuerpo);
  }

  @Delete('comisiones-metodo/:id')
  @ApiOperation({ summary: 'Eliminar una comisión' })
  eliminarComision(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.comisiones.eliminar(actor, id);
  }
}
