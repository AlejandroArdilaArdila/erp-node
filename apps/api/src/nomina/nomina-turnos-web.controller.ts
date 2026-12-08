import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  PermisoWeb,
  SesionWebGuard,
  SesionWebService,
  UsuarioActual,
  type UsuarioAutenticado,
} from '@erp/domain/auth';
import { CalculoTurnosService, TurnosService } from '@erp/domain/nomina';

/** Permisos de Turnos (modNomina: nomina.turnos.read "Ver Turnos" y .write "Crear/editar Turnos"). */
const VER = 'nomina.turnos.read';
const EDITAR = 'nomina.turnos.write';
/** Los recargos de los rotativos los pide la liquidación. */
const LIQUIDAR = 'nomina.liquidador.read';

/**
 * Registro de turnos rotativos en la aplicación web (reemplaza TurnosApi de
 * custom/nomina/class/api_turnos.class.php, /api/api.php/nomina/turnos/...). Mismas rutas y
 * cuerpos del PHP (todo POST con JSON), con el prefijo web/nomina/turnos.
 * Corrige Dolibarr: las lecturas no pedían ningún permiso; ahora piden nomina.turnos.read.
 */
@ApiTags('Web: nómina')
@Controller('web/nomina/turnos')
@UseGuards(SesionWebGuard)
export class NominaTurnosWebController {
  constructor(
    private readonly turnos: TurnosService,
    private readonly calculo: CalculoTurnosService,
    private readonly sesiones: SesionWebService,
  ) {}

  @Get('roles')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Roles de nómina activos (roles)' })
  roles() {
    return this.turnos.roles();
  }

  @Post('list-conceptos')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({
    summary: 'Conceptos de un rol: generales más los del rol, que ganan (list-conceptos)',
  })
  @ApiBody({ schema: { example: { fk_rol: 2 } } })
  conceptos(@Body() cuerpo: unknown) {
    return this.turnos.conceptos(cuerpo);
  }

  @Post('add-concepto')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({ summary: 'Crear un concepto de turno; sin fk_rol es general (add-concepto)' })
  @ApiBody({
    schema: {
      example: {
        fk_rol: 2,
        codigo: 'M',
        horas: '7.5',
        hora_inicio: '06:00',
        hora_fin: '14:00',
        aplica_almuerzo: true,
        hora_inicio_almuerzo: '10:00',
        duracion_almuerzo_min: 30,
        es_laborable: true,
        descripcion: 'Mañana',
        color: '#155FBF',
      },
    },
  })
  @ApiResponse({ status: 409, description: '{ error } ya existe ese código en el alcance' })
  crearConcepto(@Body() cuerpo: unknown) {
    return this.turnos.crearConcepto(cuerpo);
  }

  @Post('update-concepto')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({ summary: 'Cambiar un concepto de turno (update-concepto)' })
  actualizarConcepto(@Body() cuerpo: unknown) {
    return this.turnos.actualizarConcepto(cuerpo);
  }

  @Post('delete-concepto')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({ summary: 'Dar de baja un concepto de turno (delete-concepto)' })
  @ApiBody({ schema: { example: { id: 7 } } })
  eliminarConcepto(@Body() cuerpo: unknown) {
    return this.turnos.eliminarConcepto(cuerpo);
  }

  @Get('tipo-nomina')
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'TIPO_NOMINA: 1 semanal, 2 quincenal, 3 mensual (tipo-nomina)' })
  tipoNomina() {
    return this.turnos.tipoNomina();
  }

  @Post('semanas-mes')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Semanas de lunes a domingo de un mes (semanas-mes)' })
  @ApiBody({ schema: { example: { anio: 2026, mes: 12 } } })
  semanasMes(@Body() cuerpo: unknown) {
    return this.turnos.semanasMes(cuerpo);
  }

  @Post('abrir-periodo')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({
    summary:
      'Matriz del período: días, rotativos, turnos y excesos; con permiso de edición crea el período y completa F y novedades (abrir-periodo)',
  })
  @ApiBody({ schema: { example: { anio: 2026, mes: 12, subperiodo: 1 } } })
  async abrirPeriodo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.abrirPeriodo(actor, cuerpo, await this.sesiones.tienePermiso(actor, EDITAR));
  }

  @Post('informe-fichaje')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Turno asignado contra marcación real por día (informe-fichaje)' })
  @ApiBody({ schema: { example: { inicio: '2026-12-01', fin: '2026-12-31' } } })
  informeFichaje(@Body() cuerpo: unknown) {
    return this.turnos.informeFichaje(cuerpo);
  }

  @Post('recargos-rotativos')
  @HttpCode(200)
  @PermisoWeb(LIQUIDAR)
  @ApiOperation({
    summary:
      'Recargos nocturno/dominical, horas extra aprobadas, horas manuales y exceso semanal de los rotativos para la liquidación (recargos-rotativos)',
  })
  @ApiBody({ schema: { example: { fk_users: [3, 8], inicio: '2026-12-01', fin: '2026-12-31' } } })
  recargos(@Body() cuerpo: unknown) {
    return this.calculo.recargosRotativos(cuerpo);
  }

  @Post('confirmar-sin-fichaje')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({
    summary: 'Confirmar que un día sin marcación sí se trabajó (confirmar-sin-fichaje)',
  })
  @ApiBody({ schema: { example: { id: 120 } } })
  @ApiResponse({ status: 423, description: '{ error: "PERIODO_VINCULADO" }' })
  confirmarSinFichaje(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.confirmarSinFichaje(actor, cuerpo);
  }

  @Post('marcaciones-dia')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Marcaciones reales de un empleado en un día (marcaciones-dia)' })
  @ApiBody({ schema: { example: { fk_user: 3, fecha: '2026-12-05' } } })
  marcacionesDia(@Body() cuerpo: unknown) {
    return this.turnos.marcacionesDia(cuerpo);
  }

  @Post('exceso-semana')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Exceso de 42 h por semana de un empleado (exceso-semana)' })
  @ApiBody({ schema: { example: { fk_user: 3, inicio: '2026-12-01', fin: '2026-12-31' } } })
  excesoSemana(@Body() cuerpo: unknown) {
    return this.turnos.excesoSemana(cuerpo);
  }

  @Post('confirmar-exceso-semana')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({
    summary:
      'Confirmar cuántas horas del exceso semanal se pagan como extra (confirmar-exceso-semana)',
  })
  @ApiBody({
    schema: { example: { fk_user: 3, semana_inicio: '2026-12-07', horas: 4, nota: 'Inventario' } },
  })
  @ApiResponse({ status: 423, description: '{ error } cae en un período vinculado' })
  confirmarExceso(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.confirmarExcesoSemana(actor, cuerpo);
  }

  @Post('guardar-asignacion')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({ summary: 'Crear o cambiar el turno de una celda (guardar-asignacion)' })
  @ApiBody({ schema: { example: { fk_user: 3, fecha: '2026-12-05', fk_turno_tipo: 4 } } })
  @ApiResponse({ status: 423, description: '{ error } período vinculado o día de una novedad' })
  guardarAsignacion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.guardarAsignacion(actor, cuerpo);
  }

  @Post('eliminar-asignacion')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({ summary: 'Quitar el turno de una celda (eliminar-asignacion)' })
  @ApiBody({ schema: { example: { id: 120 } } })
  eliminarAsignacion(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.eliminarAsignacion(actor, cuerpo);
  }

  @Post('historial-celda')
  @HttpCode(200)
  @PermisoWeb(VER)
  @ApiOperation({ summary: 'Historial de cambios de una celda (historial-celda)' })
  @ApiBody({ schema: { example: { fk_user: 3, fecha: '2026-12-05' } } })
  historialCelda(@Body() cuerpo: unknown) {
    return this.turnos.historialCelda(cuerpo);
  }

  @Post('toggle-vinculo')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({ summary: 'Alternar borrador / vinculado del período (toggle-vinculo)' })
  @ApiBody({ schema: { example: { periodo_inicio: '2026-12-01', periodo_fin: '2026-12-31' } } })
  cambiarVinculo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.cambiarVinculo(actor, cuerpo);
  }

  @Post('actualizar-horas-manual')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({
    summary:
      'Fijar o quitar (sin horas) las horas manuales de un día; avisa solicitudes de horas extra cruzadas (actualizar-horas-manual)',
  })
  @ApiBody({
    schema: {
      example: { fk_user: 3, fecha: '2026-12-06', hora_inicio: '08:00', hora_fin: '12:00' },
    },
  })
  horasManual(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.horasManual(actor, cuerpo);
  }

  @Post('limpiar-periodo')
  @HttpCode(200)
  @PermisoWeb(EDITAR)
  @ApiOperation({
    summary: 'Quitar los turnos del período (de un rol o todos) y volver a generar F y novedades',
  })
  @ApiBody({
    schema: { example: { periodo_inicio: '2026-12-01', periodo_fin: '2026-12-31', fk_rol: 2 } },
  })
  limpiarPeriodo(@UsuarioActual() actor: UsuarioAutenticado, @Body() cuerpo: unknown) {
    return this.turnos.limpiarPeriodo(actor, cuerpo);
  }
}
