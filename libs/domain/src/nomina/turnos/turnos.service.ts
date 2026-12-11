import { Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { TurnosCatalogoService } from './turnos-catalogo.service.js';
import { TurnosCeldasService } from './turnos-celdas.service.js';
import { TurnosFichajeService } from './turnos-fichaje.service.js';
import { TurnosPeriodoService } from './turnos-periodo.service.js';
import type { ColumnaNovedad } from './turnos.tipos.js';

/**
 * Registro de turnos rotativos (reemplaza TurnosApi de custom/nomina/class/api_turnos.class.php y
 * NominaTurnos): catálogo de conceptos, matriz del período con sus F y novedades automáticas,
 * asignación por celda con su historial, horas manuales, confirmación sin fichaje, exceso semanal
 * y vínculo del período. Los permisos los exige el controlador (nomina.turnos.read / .write).
 *
 * Fachada que usan el controlador y los otros servicios: cada caso de uso vive en su servicio
 * (catálogo, período, celdas y fichaje).
 */
@Injectable()
export class TurnosService {
  constructor(
    private readonly catalogo: TurnosCatalogoService,
    private readonly periodos: TurnosPeriodoService,
    private readonly celdas: TurnosCeldasService,
    private readonly fichaje: TurnosFichajeService,
  ) {}

  roles() {
    return this.catalogo.roles();
  }

  conceptos(cuerpo: unknown) {
    return this.catalogo.conceptos(cuerpo);
  }

  crearConcepto(cuerpo: unknown): Promise<{ id: number }> {
    return this.catalogo.crearConcepto(cuerpo);
  }

  actualizarConcepto(cuerpo: unknown): Promise<{ success: true }> {
    return this.catalogo.actualizarConcepto(cuerpo);
  }

  eliminarConcepto(cuerpo: unknown): Promise<{ success: true }> {
    return this.catalogo.eliminarConcepto(cuerpo);
  }

  tipoNomina(): Promise<{ tipo_nomina: number }> {
    return this.periodos.tipoNomina();
  }

  semanasMes(cuerpo: unknown) {
    return this.periodos.semanasMes(cuerpo);
  }

  abrirPeriodo(actor: UsuarioAutenticado, cuerpo: unknown, puedeEscribir: boolean) {
    return this.periodos.abrirPeriodo(actor, cuerpo, puedeEscribir);
  }

  cambiarVinculo(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ vinculado: boolean }> {
    return this.periodos.cambiarVinculo(actor, cuerpo);
  }

  limpiarPeriodo(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ success: true }> {
    return this.periodos.limpiarPeriodo(actor, cuerpo);
  }

  guardarAsignacion(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ id: number }> {
    return this.celdas.guardarAsignacion(actor, cuerpo);
  }

  asignarDesdeFichaje(
    tx: LegacyEjecutor,
    a: { idUsuario: number; fecha: string; idTipo: number; idRegistro: number; idActor: number },
  ): Promise<'creada' | 'vinculado' | 'ocupada'> {
    return this.celdas.asignarDesdeFichaje(tx, a);
  }

  eliminarAsignacion(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ success: true }> {
    return this.celdas.eliminarAsignacion(actor, cuerpo);
  }

  historialCelda(cuerpo: unknown) {
    return this.celdas.historialCelda(cuerpo);
  }

  horasManual(actor: UsuarioAutenticado, cuerpo: unknown) {
    return this.celdas.horasManual(actor, cuerpo);
  }

  confirmarSinFichaje(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ status: 'ok' }> {
    return this.celdas.confirmarSinFichaje(actor, cuerpo);
  }

  excesoSemana(cuerpo: unknown) {
    return this.fichaje.excesoSemana(cuerpo);
  }

  confirmarExcesoSemana(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ success: true }> {
    return this.fichaje.confirmarExcesoSemana(actor, cuerpo);
  }

  informeFichaje(cuerpo: unknown) {
    return this.fichaje.informeFichaje(cuerpo);
  }

  marcacionesDia(cuerpo: unknown) {
    return this.fichaje.marcacionesDia(cuerpo);
  }

  liberarNovedad(
    tx: LegacyEjecutor,
    columna: ColumnaNovedad,
    idNovedad: number,
    idActor: number,
    fechas: readonly string[] | null = null,
  ): Promise<number> {
    return this.periodos.liberarNovedad(tx, columna, idNovedad, idActor, fechas);
  }

  sincronizarNovedad(
    tx: LegacyEjecutor,
    columna: ColumnaNovedad,
    idNovedad: number,
    idActor: number,
  ): Promise<void> {
    return this.periodos.sincronizarNovedad(tx, columna, idNovedad, idActor);
  }
}
