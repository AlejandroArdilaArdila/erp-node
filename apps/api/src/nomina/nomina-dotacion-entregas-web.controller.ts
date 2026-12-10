import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { DotacionEntregasService } from '@erp/domain/nomina';

const LEER = 'nomina.dotacion.read';
const ESCRIBIR = 'nomina.dotacion.write';

/**
 * Entregas de dotación por periodo en la aplicación web (reemplaza la mitad de entregas de
 * custom/nomina/class/api_dotacion.class.php): periodos, lista de quién tiene derecho, registro
 * (con inventario por talla), devoluciones, datos del acta, acta firmada y paz y salvo. Leer pide
 * nomina.dotacion.read; registrar, nomina.dotacion.write (el administrador siempre puede).
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/dotacion')
@UseGuards(SesionWebGuard)
export class NominaDotacionEntregasWebController {
  constructor(
    private readonly entregas: DotacionEntregasService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Get('periodos')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Periodos, fechas sugeridas, emisores, formas e inventario' })
  @ApiResponse({ status: 503, description: '{ error } falta actualizar el módulo de Nómina' })
  async periodos(@UsuarioActual() actor: UsuarioAutenticado) {
    return this.entregas.periodos(actor, await this.sesiones.tienePermiso(actor, ESCRIBIR));
  }

  @Post('periodos/abrir')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Abrir un periodo y armar la lista de quién tiene derecho' })
  @ApiBody({ schema: { example: { fecha_limite: '2026-04-30', valor_defecto: 150000 } } })
  abrirPeriodo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.abrirPeriodo(actor, cuerpo);
  }

  @Post('periodos/guardar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Nombre, valor por persona y nota de un periodo abierto' })
  @ApiBody({ schema: { example: { rowid: 1, label: 'Dotación abril 2026', valor_defecto: 0 } } })
  guardarPeriodo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.guardarPeriodo(actor, cuerpo);
  }

  @Post('periodos/actualizar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Rehacer la lista con la configuración actual (solo pendientes)' })
  @ApiBody({ schema: { example: { rowid: 1 } } })
  actualizarPeriodo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.actualizarPeriodo(actor, cuerpo);
  }

  @Post('periodos/estado')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Cerrar o reabrir un periodo' })
  @ApiBody({ schema: { example: { rowid: 1, estado: 'CERRADO' } } })
  estadoPeriodo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.estadoPeriodo(actor, cuerpo);
  }

  @Post('periodos/eliminar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Eliminar un periodo sin entregas registradas' })
  @ApiBody({ schema: { example: { rowid: 1 } } })
  eliminarPeriodo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.eliminarPeriodo(actor, cuerpo);
  }

  @Get('periodos/:id/entregas')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Entregas de un periodo' })
  @ApiResponse({ status: 404, description: '{ error } el periodo no existe' })
  entregasPeriodo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) periodo: number,
  ) {
    return this.entregas.entregas(actor, periodo);
  }

  @Get('entregas/:id')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Una entrega con sus elementos' })
  entrega(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.entregas.entrega(actor, id);
  }

  @Post('entregas/registrar')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Registrar una entrega (entregada, no entregada o pendiente)' })
  @ApiBody({
    schema: {
      example: {
        rowid: 10,
        estado: 'ENTREGADO',
        fecha_entrega: '2026-04-20',
        forma_entrega: 'FISICA',
        fk_entrepot: 1,
        detalle: [{ rowid: 31, entregado: 1, medida: 'M' }],
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } inventario con contabilización automática' })
  registrar(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.registrar(actor, cuerpo);
  }

  @Post('entregas/registrar-varias')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Marcar varias pendientes como entregadas con la misma fecha' })
  @ApiBody({ schema: { example: { ids: [10, 11], fecha_entrega: '2026-04-20' } } })
  registrarVarias(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.registrarVarias(actor, cuerpo);
  }

  @Post('entregas/inventario')
  @HttpCode(200)
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Producto y existencia por elemento según la talla y la bodega' })
  @ApiBody({ schema: { example: { rowid: 10, fk_entrepot: 1, tallas: { '31': 'M' } } } })
  inventario(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.inventarioEntrega(actor, cuerpo);
  }

  @Get('entregas/:id/devoluciones')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Devoluciones de una entrega' })
  devoluciones(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.entregas.devoluciones(actor, id);
  }

  @Post('entregas/devolucion')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Registrar la devolución de elementos de una entrega física' })
  @ApiBody({
    schema: {
      example: {
        fk_entrega: 10,
        fecha: '2026-05-02',
        motivo: 'TALLA',
        reingresa: 1,
        filas: [{ fk_det: 31, cantidad: 1, medida_nueva: 'L' }],
      },
    },
  })
  registrarDevolucion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.registrarDevolucion(actor, cuerpo);
  }

  @Post('devoluciones/anular')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Anular una devolución (revierte su inventario)' })
  @ApiBody({ schema: { example: { rowid: 5 } } })
  anularDevolucion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.anularDevolucion(actor, cuerpo);
  }

  @Get('entregas/:id/acta')
  @PermisoWeb(LEER)
  @ApiOperation({
    summary: 'Variables y filas del acta de entrega (el PDF lo genera el ERP clásico)',
  })
  datosActa(@UsuarioActual() actor: UsuarioAutenticado, @Param('id', ParseIntPipe) id: number) {
    return this.entregas.datosActa(actor, id);
  }

  @Post('entregas/acta-firmada')
  @HttpCode(200)
  @PermisoWeb(ESCRIBIR)
  @ApiOperation({ summary: 'Subir el acta firmada (PDF, JPG o PNG en base64, hasta 10 MB)' })
  @ApiBody({ schema: { example: { rowid: 10, nombre: 'acta.pdf', base64: 'JVBERi0x...' } } })
  actaFirmada(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.entregas.actaFirmada(actor, cuerpo);
  }

  @Get('entregas/:id/archivo')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Descargar el acta generada o la firmada' })
  @ApiQuery({ name: 'cual', required: false, description: 'acta (defecto) o firmada' })
  async archivo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Query('cual') cual: unknown,
  ): Promise<StreamableFile> {
    const a = await this.entregas.archivo(actor, id, cual);
    return new StreamableFile(a.contenido, {
      type: a.tipo,
      disposition: `attachment; filename="${a.nombre}"`,
      length: a.contenido.length,
    });
  }

  @Get('empleado/:idUsuario/paz-y-salvo')
  @PermisoWeb(LEER)
  @ApiOperation({ summary: 'Estado de la dotación del empleado para el paz y salvo' })
  @ApiQuery({ name: 'hasta', required: false, description: 'AAAA-MM-DD (fecha de retiro)' })
  pazYSalvo(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('idUsuario', ParseIntPipe) idUsuario: number,
    @Query('hasta') hasta: unknown,
  ) {
    return this.entregas.pazYSalvo(actor, idUsuario, hasta);
  }
}
