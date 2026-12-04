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
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import {
  BloqueosPeriodosService,
  type CierreAutomatico,
  type DiferenciaDocumento,
  type Diferencias,
  type EntradaHistorial,
  type ExcepcionNaturaleza,
  OperacionBloqueosService,
  type PantallaBloqueos,
  type ReglasCierre,
  type SaldoFotoVsActual,
  type VistaPrevia,
} from '@erp/domain/contabilidad';

const LEER = 'integros.bloqueoperiodos.leer';
const BLOQUEAR = 'integros.bloqueoperiodos.bloquear';
const REABRIR = 'integros.bloqueoperiodos.reabrir';

/**
 * Bloqueos de periodos contables en la aplicación web (reemplaza
 * custom/integros/src/configuracion/bloqueos_conf.php y su API bloqueosconf). Ver: permiso
 * integros.bloqueoperiodos.leer; bloquear, rebloquear, programar, verificar y cambiar la
 * configuración: integros.bloqueoperiodos.bloquear; reabrir: integros.bloqueoperiodos.reabrir.
 */
@ApiTags('Web: contabilidad')
@Controller('web/contabilidad/bloqueos')
@UseGuards(SesionWebGuard)
@PermisoWeb(LEER)
export class BloqueosPeriodosWebController {
  constructor(
    private readonly bloqueos: BloqueosPeriodosService,
    private readonly operacion: OperacionBloqueosService,
  ) {}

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
