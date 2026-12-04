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
import { ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  ActaCierreService,
  type ArchivoGenerado,
  type ArchivoSubido,
  BloqueosPeriodosService,
  type CierreAutomatico,
  type DiferenciaDocumento,
  type Diferencias,
  type EntradaHistorial,
  type DocumentoTardioDetalle,
  type ExcepcionNaturaleza,
  MAX_BYTES_RADIAN,
  OperacionBloqueosService,
  type PantallaBloqueos,
  RadianService,
  type ReglasCierre,
  type ResultadoCargaRadian,
  type ResumenRadian,
  type ResumenTardios,
  type SaldoFotoVsActual,
  type Simulacion,
  SimulacionCierreService,
  TardiosService,
  type VistaPrevia,
} from '@erp/domain/contabilidad';

const LEER = 'integros.bloqueoperiodos.leer';
const BLOQUEAR = 'integros.bloqueoperiodos.bloquear';
const REABRIR = 'integros.bloqueoperiodos.reabrir';

/**
 * Bloqueos de periodos contables en la aplicación web (reemplaza
 * custom/integros/src/configuracion/bloqueos_conf.php y su API bloqueosconf). Ver: permiso
 * integros.bloqueoperiodos.leer; bloquear, rebloquear, programar, verificar y cambiar la
 * configuración, cargar el listado de la DIAN y marcar sus documentos:
 * integros.bloqueoperiodos.bloquear; reabrir: integros.bloqueoperiodos.reabrir. El acta, el
 * anexo, la simulación, los documentos tardíos y el listado de la DIAN se consultan con leer.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/bloqueos')
@UseGuards(SesionWebGuard)
@PermisoWeb(LEER)
export class BloqueosPeriodosWebController {
  constructor(
    private readonly bloqueos: BloqueosPeriodosService,
    private readonly operacion: OperacionBloqueosService,
    private readonly actas: ActaCierreService,
    private readonly tardios: TardiosService,
    private readonly radian: RadianService,
    private readonly simulacion: SimulacionCierreService,
  ) {}

  /** Archivo para descargar con su nombre. */
  private descarga(a: ArchivoGenerado): StreamableFile {
    return new StreamableFile(a.contenido, {
      type: a.tipo,
      disposition: `attachment; filename="${a.nombre}"`,
      length: a.contenido.length,
    });
  }

  @Get()
  @ApiOperation({
    summary:
      'Periodos bloqueados, protección del libro, cierre automático, reglas, excepciones y usuarios',
  })
  pantalla(): Promise<PantallaBloqueos> {
    return this.bloqueos.pantalla();
  }

  @Get(':id/historial')
  @ApiOperation({ summary: 'Bitácora de un bloqueo' })
  @ApiResponse({ status: 404, description: '{ error } el bloqueo no existe' })
  historial(@Param('id', ParseIntPipe) id: number): Promise<EntradaHistorial[]> {
    return this.bloqueos.historial(id);
  }

  @Post('vista-previa')
  @HttpCode(200)
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Totales del periodo y revisión de pendientes antes de bloquearlo' })
  @ApiBody({
    schema: {
      example: { modo: 'mes', desde: '2026-09', hasta: '2026-09', alcance: 'todo', grupos: [] },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } fechas o grupos inválidos' })
  vistaPrevia(@Body() cuerpo: unknown): Promise<VistaPrevia> {
    return this.operacion.previsualizar(cuerpo);
  }

  @Post()
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({
    summary: 'Bloquear (uno por mes en modo mes), programar el bloqueo o cerrar el periodo 13',
  })
  @ApiBody({
    schema: {
      example: {
        modo: 'mes',
        desde: '2026-09',
        hasta: '2026-09',
        alcance: 'grupos',
        grupos: ['ventas'],
        motivo: 'Cierre de septiembre',
        programada: '2026-10-08 06:00',
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: '{ error, revision? } dato inválido, cruce con otro bloqueo o pendientes',
  })
  crear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<{ mensaje: string; ids: number[] }> {
    return this.operacion.crear(actor, cuerpo);
  }

  @Post(':id/reabrir')
  @HttpCode(200)
  @PermisoWeb(REABRIR)
  @ApiOperation({ summary: 'Reabrir por unas horas; al vencer se vuelve a bloquear solo' })
  @ApiBody({ schema: { example: { motivo: 'Corregir la factura FV-120', horas: 2 } } })
  @ApiResponse({ status: 400, description: '{ error } no está bloqueado, sin motivo u horas' })
  reabrir(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    return this.operacion.reabrir(actor, id, cuerpo);
  }

  @Post(':id/rebloquear')
  @HttpCode(200)
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Volver a bloquear un periodo reabierto (foto nueva y comparación)' })
  rebloquear(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ mensaje: string; diferencias: Diferencias<DiferenciaDocumento> | null }> {
    return this.operacion.rebloquear(actor, id);
  }

  @Post(':id/cancelar')
  @HttpCode(200)
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Cancelar un bloqueo programado que no se ha ejecutado' })
  cancelar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    return this.operacion.cancelarProgramado(actor, id, cuerpo);
  }

  @Post(':id/verificar')
  @HttpCode(200)
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Comparar ya la foto del periodo con el libro actual' })
  verificar(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ igual: boolean; mensaje: string; diferencias: Diferencias<DiferenciaDocumento> }> {
    return this.operacion.verificar(actor, id);
  }

  @Get(':id/saldos')
  @ApiOperation({ summary: 'Saldos por cuenta: foto contra el libro actual' })
  saldos(@Param('id', ParseIntPipe) id: number): Promise<SaldoFotoVsActual[]> {
    return this.operacion.saldos(id);
  }

  @Get(':id/documentos')
  @ApiOperation({ summary: 'Documentos cambiados, nuevos o eliminados desde la foto' })
  documentos(
    @Param('id', ParseIntPipe) id: number,
  ): Promise<Array<DiferenciaDocumento & { cambio: string }>> {
    return this.operacion.documentos(id);
  }

  @Get(':id/acta')
  @ApiOperation({ summary: 'Acta de cierre contable en PDF' })
  @ApiResponse({ status: 404, description: '{ error } el bloqueo no existe' })
  async acta(@Param('id', ParseIntPipe) id: number): Promise<StreamableFile> {
    return this.descarga(await this.actas.acta(id));
  }

  @Get(':id/anexo')
  @ApiOperation({
    summary: 'Anexo del acta en Excel: saldos por cuenta y por tercero, consecutivos y avisos',
  })
  @ApiResponse({ status: 400, description: '{ error } el bloqueo todavía no tiene foto' })
  @ApiResponse({ status: 404, description: '{ error } el bloqueo no existe' })
  async anexo(@Param('id', ParseIntPipe) id: number): Promise<StreamableFile> {
    return this.descarga(await this.actas.anexo(id));
  }

  @Get('simulacion')
  @ApiOperation({
    summary: 'Qué pasaría si se cerrara el mes (solo lee: no bloquea, no anota, no avisa)',
  })
  @ApiResponse({ status: 400, description: '{ error } mes inválido (AAAA-MM)' })
  simular(@Query('mes') mes = ''): Promise<Simulacion> {
    return this.simulacion.simular(mes);
  }

  @Get('tardios')
  @ApiOperation({
    summary: 'Documentos registrados después del fin del mes, por área: historial y umbral',
  })
  resumenTardios(@Query('mes') mes = ''): Promise<ResumenTardios> {
    return this.tardios.resumen(mes || null);
  }

  @Get('tardios/detalle')
  @ApiOperation({ summary: 'Documentos tardíos de un mes (AAAA-MM), opcionalmente de un área' })
  detalleTardios(
    @Query('mes') mes = '',
    @Query('area') area = '',
  ): Promise<DocumentoTardioDetalle[]> {
    return this.tardios.detalle(mes, area || null);
  }

  @Put('tardios')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Umbral (vacío = el sugerido) y responsables de cada área' })
  @ApiBody({
    schema: { example: { umbrales: { ventas: 5, compras: '' }, responsables: { ventas: [3] } } },
  })
  @ApiResponse({ status: 400, description: '{ error } umbral inválido' })
  guardarTardios(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ResumenTardios> {
    return this.tardios.guardar(actor, cuerpo);
  }

  @Get('radian')
  @ApiOperation({ summary: 'Documentos de la DIAN del mes (AAAA-MM) frente a las compras' })
  @ApiResponse({ status: 400, description: '{ error } mes inválido' })
  resumenRadian(@Query('mes') mes = ''): Promise<ResumenRadian> {
    return this.radian.resumenMes(mes);
  }

  @Post('radian')
  @PermisoWeb(BLOQUEAR)
  @UseInterceptors(
    // Más que el tope: el servicio responde el mensaje de archivo muy grande
    FileInterceptor('archivo', { limits: { fileSize: MAX_BYTES_RADIAN * 2, files: 1 } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Cargar el listado de recibidos de la DIAN (campo "archivo": .zip o .xlsx, 15 MB)',
  })
  @ApiResponse({ status: 400, description: '{ error } archivo inválido o de otra empresa' })
  cargarRadian(
    @UsuarioActual() actor: UsuarioAutenticado,
    @UploadedFile() archivo: ArchivoSubido | undefined,
  ): Promise<ResultadoCargaRadian> {
    return this.radian.cargar(actor, archivo);
  }

  @Post('radian/:id/revisado')
  @HttpCode(200)
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({
    summary: 'Marcar un documento de la DIAN como revisado (no se causa) o quitar la marca',
  })
  @ApiBody({ schema: { example: { revisado: true, motivo: 'Factura de otra sede' } } })
  @ApiResponse({ status: 400, description: '{ error } sin motivo' })
  @ApiResponse({ status: 404, description: '{ error } el documento no existe' })
  marcarRadian(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    return this.radian.marcar(actor, id, cuerpo);
  }

  @Put('cierre-automatico')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Cierre automático del mes anterior: día, aviso y a quién avisar' })
  @ApiBody({ schema: { example: { activo: true, dia: 8, diasAviso: 3, usuarios: [1, 5] } } })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  cierreAutomatico(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<CierreAutomatico> {
    return this.bloqueos.guardarCierreAutomatico(actor, cuerpo);
  }

  @Put('reglas')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Reglas del cierre; los cambios quedan en la bitácora' })
  @ApiBody({
    schema: {
      example: {
        sinContabilizar: 'rechazar',
        maxHorasReapertura: 5,
        volteadas: 'avisar',
        cuentasTercero: '13,22,23,2805',
      },
    },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido' })
  reglas(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ReglasCierre> {
    return this.bloqueos.guardarReglas(actor, cuerpo);
  }

  @Post('excepciones')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Nueva cuenta con saldo contrario permitido' })
  @ApiBody({
    schema: { example: { prefijo: '1592', naturaleza: 'credito', descripcion: 'Depreciación' } },
  })
  @ApiResponse({ status: 400, description: '{ error } dato inválido o prefijo repetido' })
  crearExcepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Body() cuerpo: unknown,
  ): Promise<ExcepcionNaturaleza[]> {
    return this.bloqueos.guardarExcepcion(actor, null, cuerpo);
  }

  @Put('excepciones/:id')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Editar una cuenta con saldo contrario permitido' })
  @ApiResponse({ status: 404, description: '{ error } la excepción no existe' })
  editarExcepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
    @Body() cuerpo: unknown,
  ): Promise<ExcepcionNaturaleza[]> {
    return this.bloqueos.guardarExcepcion(actor, id, cuerpo);
  }

  @Delete('excepciones/:id')
  @PermisoWeb(BLOQUEAR)
  @ApiOperation({ summary: 'Eliminar una cuenta con saldo contrario permitido' })
  @ApiResponse({ status: 404, description: '{ error } la excepción no existe' })
  eliminarExcepcion(
    @UsuarioActual() actor: UsuarioAutenticado,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<ExcepcionNaturaleza[]> {
    return this.bloqueos.eliminarExcepcion(actor, id);
  }
}
