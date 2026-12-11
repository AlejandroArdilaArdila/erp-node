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
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SesionWebGuard, UsuarioActual, type UsuarioAutenticado } from '@erp/domain/auth';
import { CorreoService, CuentasCorreoService, PlantillasCorreoService } from '@erp/domain/correo';

/**
 * Administración · Correo: cuentas de envío (SMTP, Microsoft 365 Graph, Google Workspace), cuenta
 * por defecto y por tipo de documento, y correo de prueba. Solo administradores (lo revisa el
 * servicio). Los secretos nunca se devuelven.
 */
@ApiTags('Web: correo')
@Controller('web/correo')
@UseGuards(SesionWebGuard)
export class CorreoWebController {
  constructor(
    private readonly cuentas: CuentasCorreoService,
    private readonly correo: CorreoService,
    private readonly plantillas: PlantillasCorreoService,
  ) {}

  @Get('cuentas')
  @ApiOperation({ summary: 'Cuentas (sin secretos), tipos de documento con su cuenta y límites' })
  @ApiResponse({ status: 403, description: '{ error: "Solo el administrador…" }' })
  estado(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.cuentas.estado(actor);
  }

  @Post('cuentas')
  @ApiOperation({ summary: 'Crea una cuenta (la primera queda por defecto)' })
  @ApiBody({
    schema: {
      example: {
        proveedor: 'graph',
        nombre: 'Facturación',
        remitente: 'facturacion@empresa.com',
        nombreRemitente: 'Empresa S.A.S.',
        responderA: '',
        activa: true,
        tenant: 'empresa.onmicrosoft.com',
        clienteId: '00000000-0000-0000-0000-000000000000',
        secreto: '********',
      },
    },
  })
  crear(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cuentas.crear(actor, cuerpo);
  }

  @Put('cuentas/:id')
  @ApiOperation({ summary: 'Edita una cuenta; un secreto vacío conserva el guardado' })
  editar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuentas.editar(actor, id, cuerpo);
  }

  @Delete('cuentas/:id')
  @ApiOperation({ summary: 'Elimina una cuenta (no la por defecto si hay otras)' })
  eliminar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cuentas.eliminar(actor, id);
  }

  @Put('cuentas/:id/por-defecto')
  @ApiOperation({ summary: 'Marca la cuenta por defecto' })
  porDefecto(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.cuentas.porDefecto(actor, id);
  }

  @Post('cuentas/:id/probar')
  @ApiOperation({ summary: 'Envía un correo de prueba con la cuenta y guarda el resultado' })
  @ApiBody({ schema: { example: { para: 'yo@empresa.com' } } })
  @ApiResponse({ status: 201, description: '{ ok: true|false, mensaje }' })
  probar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.cuentas.probar(actor, id, cuerpo);
  }

  @Put('usos')
  @ApiOperation({ summary: 'Desde qué cuenta sale un tipo de documento (null = la por defecto)' })
  @ApiBody({ schema: { example: { tipo: 'factura', idCuenta: 2 } } })
  asignarUso(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.cuentas.asignarUso(actor, cuerpo);
  }

  // ── Envíos (cola e historial) ──

  @Get('envios')
  @ApiOperation({ summary: 'Envíos entre dos fechas, con conteo por estado (máx. 5.000)' })
  listar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Query('desde') desde: string,
    @Query('hasta') hasta: string,
    @Query('estado') estado?: string,
    @Query('tipo') tipo?: string,
  ) {
    return this.correo.listar(actor, {
      desde,
      hasta,
      estado: estado || null,
      tipo: tipo || null,
    });
  }

  @Get('lotes/:lote')
  @ApiOperation({
    summary: 'Avance de un envío masivo: sus correos y cuántos hay en cada estado',
  })
  avanceLote(@UsuarioActual() actor: UsuarioAutenticado, @Param('lote') lote: string) {
    return this.correo.avanceLote(actor, lote);
  }

  @Post('envios')
  @ApiOperation({ summary: 'Encola un correo escrito a mano (tipo «otros avisos»)' })
  @ApiBody({
    schema: {
      example: { para: 'cliente@correo.com', cc: '', asunto: 'Aviso', mensaje: 'Texto del correo' },
    },
  })
  encolar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.correo.encolarManual(actor, cuerpo);
  }

  @Get('envios/:id')
  @ApiOperation({ summary: 'Un envío con su cuerpo HTML' })
  detalle(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.correo.detalle(actor, id);
  }

  @Get('envios/:id/adjuntos/:indice')
  @ApiOperation({ summary: 'Descarga un adjunto del envío' })
  async adjunto(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Param('indice', ParseIntPipe) indice: number,
  ) {
    const a = await this.correo.adjunto(actor, id, indice);
    return new StreamableFile(a.contenido, {
      type: a.tipo ?? 'application/octet-stream',
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(a.nombre)}`,
      length: a.contenido.length,
    });
  }

  @Post('envios/:id/reenviar')
  @ApiOperation({ summary: 'Vuelve a encolar el mismo correo (queda como un envío nuevo)' })
  reenviar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.correo.reenviar(actor, id);
  }

  @Post('envios/:id/cancelar')
  @ApiOperation({ summary: 'Cancela un envío pendiente' })
  cancelar(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.correo.cancelar(actor, id);
  }

  // ── Plantillas ──

  @Get('plantillas')
  @ApiOperation({ summary: 'Plantillas por tipo de documento, con sus variables' })
  estadoPlantillas(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.plantillas.estado(actor);
  }

  @Get('plantillas/sugerida/:tipo')
  @ApiOperation({ summary: 'La plantilla sugerida de un tipo de documento' })
  sugerida(@UsuarioActual() actor: UsuarioAutenticado, @Param('tipo') tipo: string) {
    return this.plantillas.sugerida(actor, tipo);
  }

  @Post('plantillas/vista-previa')
  @ApiOperation({ summary: 'Asunto y contenido con valores de ejemplo' })
  @ApiBody({
    schema: {
      example: { tipo: 'factura', asunto: 'Factura __REF__', contenido: '<p>Hola __TERCERO__</p>' },
    },
  })
  vistaPrevia(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.plantillas.vistaPrevia(actor, cuerpo);
  }

  @Post('plantillas')
  @ApiOperation({ summary: 'Crea una plantilla' })
  @ApiBody({
    schema: {
      example: {
        tipo: 'factura',
        nombre: 'Factura electrónica',
        asunto: 'Factura __REF__ de __EMPRESA__',
        contenido: '<p>Hola __TERCERO__</p>',
        adjuntar: true,
        activa: true,
        privada: false,
        predeterminada: true,
        posicion: 100,
      },
    },
  })
  crearPlantilla(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.plantillas.crear(actor, cuerpo);
  }

  @Put('plantillas/:id')
  @ApiOperation({ summary: 'Edita una plantilla' })
  editarPlantilla(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ) {
    return this.plantillas.editar(actor, id, cuerpo);
  }

  @Delete('plantillas/:id')
  @ApiOperation({ summary: 'Elimina una plantilla' })
  eliminarPlantilla(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.plantillas.eliminar(actor, id);
  }
}
