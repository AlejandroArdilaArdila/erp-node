import { Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { CalculoTurnosService } from './calculo-turnos.service.js';
import { esFecha, masDias } from '../comun/fechas.js';
import { minutosDe } from '../recargos/clasificacion.js';
import { horasDe, rango } from './horas.js';
import { TurnosRepositorio } from './turnos.repositorio.js';
import { type ColumnaNovedad, COLUMNAS_NOVEDAD } from './turnos.tipos.js';
import {
  ACCIONES,
  bloqueado,
  CODIGOS_NOVEDAD,
  type Cuerpo,
  DE_NOVEDAD_CAMBIAR,
  DE_NOVEDAD_ELIMINAR,
  entero,
  malo,
  textoDe,
  VINCULADO,
} from './turnos.reglas.js';
import { TurnosAsignacionRepositorio } from './turnos-asignacion.repositorio.js';
import { TurnosPeriodoRepositorio } from './turnos-periodo.repositorio.js';

/**
 * Celdas de la matriz de turnos: asignación por empleado y día con su historial, horas manuales
 * y confirmación sin fichaje.
 */
@Injectable()
export class TurnosCeldasService {
  constructor(
    private readonly repo: TurnosRepositorio,
    private readonly asignaciones: TurnosAsignacionRepositorio,
    private readonly periodos: TurnosPeriodoRepositorio,
    private readonly calculo: CalculoTurnosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  // ── Celdas ──────────────────────────────────────────────────────────────────────────────

  /** Crea o cambia el turno de un empleado en una fecha (guardar-asignacion). */
  async guardarAsignacion(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ id: number }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const fecha = textoDe(c.fecha);
    const idTipo = entero(c.fk_turno_tipo);
    if (idUsuario <= 0 || !fecha || idTipo <= 0) {
      throw malo('fk_user, fecha y fk_turno_tipo son requeridos');
    }
    if (!esFecha(fecha)) throw malo('fecha debe ser AAAA-MM-DD');
    return this.transacciones.ejecutar(async (tx) => {
      if ((await this.repo.bloquearUsuarios(tx, [idUsuario])).size === 0) {
        throw new NotFoundException({ error: 'Empleado no encontrado' });
      }
      if (await this.periodos.vinculadoParaFecha(tx, fecha)) throw bloqueado(VINCULADO);
      const concepto = await this.repo.concepto(tx, idTipo);
      const aplica =
        concepto?.activo &&
        (concepto.fkRol === null ||
          (await this.repo.rolEmpleado(tx, idUsuario)) === concepto.fkRol);
      if (!concepto || !aplica) throw malo('Ese concepto no aplica al rol de este empleado');
      if (CODIGOS_NOVEDAD.has(concepto.codigo)) {
        throw malo(
          'Ese concepto (Vacación/Incapacidad/Licencia/Inasistencia) no se puede asignar a mano — solo se completa automáticamente desde el registro real',
        );
      }
      const ahora = this.ahora();
      const actual = await this.asignaciones.asignacionDelDia(tx, idUsuario, fecha);
      if (actual) {
        if (actual.idTipo === idTipo) return { id: actual.id };
        if (COLUMNAS_NOVEDAD.some((col) => actual.origen[col] !== null)) {
          throw bloqueado(DE_NOVEDAD_CAMBIAR);
        }
        await this.asignaciones.cambiarTipo(tx, actual.id, idTipo, actor.id, ahora);
        await this.asignaciones.registrarLog(tx, {
          idAsignacion: actual.id,
          idUsuario,
          fecha,
          accion: 2,
          anterior: actual.codigo,
          nuevo: concepto.codigo,
          idActor: actor.id,
          ahora,
        });
        return { id: actual.id };
      }
      return {
        id: await crearConLog(
          this.asignaciones,
          tx,
          idUsuario,
          fecha,
          idTipo,
          concepto.codigo,
          actor.id,
          ahora,
        ),
      };
    });
  }

  /**
   * Turno que eligió un rotativo al marcar Entrada sin nada planificado (Control de tiempo,
   * escribirAsignacionDesdeFichaje): crea la celda con su log, dentro de la transacción de la
   * marcación. Nunca pisa una celda ya ocupada ni escribe en un período vinculado.
   */
  async asignarDesdeFichaje(
    tx: LegacyEjecutor,
    a: { idUsuario: number; fecha: string; idTipo: number; idRegistro: number; idActor: number },
  ): Promise<'creada' | 'vinculado' | 'ocupada'> {
    if (await this.periodos.vinculadoParaFecha(tx, a.fecha)) return 'vinculado';
    if (await this.asignaciones.asignacionDelDia(tx, a.idUsuario, a.fecha)) return 'ocupada';
    const concepto = await this.repo.concepto(tx, a.idTipo);
    const ahora = this.ahora();
    const id = await this.asignaciones.crearAsignacion(tx, { ...a, ahora });
    await this.asignaciones.registrarLog(tx, {
      idAsignacion: id,
      idUsuario: a.idUsuario,
      fecha: a.fecha,
      accion: 1,
      anterior: null,
      nuevo: concepto?.codigo ?? null,
      idActor: a.idActor,
      ahora,
    });
    return 'creada';
  }

  /** Baja lógica del turno de una celda (eliminar-asignacion). */
  async eliminarAsignacion(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ success: true }> {
    const id = entero(((cuerpo ?? {}) as Cuerpo).id);
    if (id <= 0) throw malo('id requerido');
    return this.transacciones.ejecutar(async (tx) => {
      const a = await this.asignaciones.asignacion(tx, id, false);
      // Corrige Dolibarr: respondía 500
      if (!a) throw new NotFoundException({ error: 'No existe ese registro' });
      if (await this.periodos.vinculadoParaFecha(tx, a.fecha)) throw bloqueado(VINCULADO);
      if (COLUMNAS_NOVEDAD.some((col) => a.origen[col] !== null))
        throw bloqueado(DE_NOVEDAD_ELIMINAR);
      const ahora = this.ahora();
      await this.asignaciones.baja(tx, id, actor.id, ahora);
      await this.asignaciones.registrarLog(tx, {
        idAsignacion: id,
        idUsuario: a.idUsuario,
        fecha: a.fecha,
        accion: 3,
        anterior: a.codigo,
        nuevo: null,
        idActor: actor.id,
        ahora,
      });
      return { success: true as const };
    });
  }

  async historialCelda(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const fecha = textoDe(c.fecha);
    if (idUsuario <= 0 || !fecha) throw malo('fk_user y fecha son requeridos');
    if (!esFecha(fecha)) throw malo('fecha debe ser AAAA-MM-DD');
    return (
      await this.asignaciones.historialCelda(this.repo.ejecutorLectura(), idUsuario, fecha)
    ).map((h) => ({
      accion: h.accion,
      accion_label: ACCIONES[h.accion] ?? '',
      codigo_anterior: h.anterior,
      codigo_nuevo: h.nuevo,
      usuario: h.usuario,
      fecha_hora: h.tms,
    }));
  }

  /**
   * Fija (o quita, sin horas) las horas manuales trabajadas un día, para cuando alguien trabajó un
   * F sin cambiarle el código; avisa las solicitudes de horas extra que se cruzan
   * (actualizar-horas-manual).
   */
  async horasManual(actor: UsuarioAutenticado, cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const fecha = textoDe(c.fecha);
    const desde = textoDe(c.hora_inicio);
    const hasta = textoDe(c.hora_fin);
    if (idUsuario <= 0 || !fecha) throw malo('fk_user y fecha son requeridos');
    if (!esFecha(fecha)) throw malo('fecha debe ser AAAA-MM-DD');
    // Corrige Dolibarr: con solo una de las dos horas borraba las horas manuales sin avisar
    if ((desde === '') !== (hasta === '')) throw malo('Indica la hora de inicio y la de fin');
    const quitar = desde === '';
    const hora = /^([01]\d|2[0-3]):([0-5]\d)$/;
    if (!quitar && (!hora.test(desde) || !hora.test(hasta))) throw malo('Hora inválida');

    const entorno = await this.calculo.entorno();
    await this.transacciones.ejecutar(async (tx) => {
      if (await this.periodos.vinculadoParaFecha(tx, fecha)) throw bloqueado(VINCULADO);
      const a = await this.asignaciones.asignacionDelDia(tx, idUsuario, fecha);
      if (!a) {
        throw new NotFoundException({ error: 'No hay ningún turno asignado ese día todavía' });
      }
      let min = minutosDe(hasta) - minutosDe(desde);
      if (min <= 0) min += 1440; // cruza la medianoche
      await this.asignaciones.horasManual(
        tx,
        a.id,
        quitar
          ? null
          : { horas: horasDe(min).toString(), inicio: `${desde}:00`, fin: `${hasta}:00` },
        actor.id,
        this.ahora(),
      );
    });

    // Si ya hay una solicitud de horas extra en ese rango, se avisa: nómina paga el tramo una vez
    const cruces: Array<{ fecha: string; hora_desde: string; hora_hasta: string; estado: string }> =
      [];
    if (!quitar && entorno.horasExtra) {
      const [a, b] = rango(desde, hasta);
      const solicitudes = await this.periodos.solicitudesExtra(
        this.repo.ejecutorLectura(),
        idUsuario,
        [fecha, masDias(fecha, 1)],
      );
      for (const s of solicitudes) {
        const offset = s.fecha === fecha ? 0 : 1440;
        const [x, y] = rango(s.desde, s.hasta);
        if (Math.min(b, y + offset) > Math.max(a, x + offset)) {
          cruces.push({
            fecha: s.fecha,
            hora_desde: s.desde.slice(0, 5),
            hora_hasta: s.hasta.slice(0, 5),
            estado: s.estado,
          });
        }
      }
    }
    return { success: true as const, cruces };
  }

  /**
   * El coordinador confirma que un día laborable sin marcación real sí se trabajó
   * (confirmar-sin-fichaje; cuenta cuando NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE está activa).
   */
  async confirmarSinFichaje(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ status: 'ok' }> {
    const id = entero(((cuerpo ?? {}) as Cuerpo).id);
    if (id <= 0) throw malo('id requerido');
    const entorno = await this.calculo.entorno();
    return this.transacciones.ejecutar(async (tx) => {
      const a = await this.asignaciones.asignacion(tx, id, entorno.registro);
      if (!a) throw new NotFoundException({ error: 'No existe ese registro' });
      if (await this.periodos.vinculadoParaFecha(tx, a.fecha)) throw bloqueado('PERIODO_VINCULADO');
      if (!a.esLaborable) throw malo('Este día no es laborable, no hay nada que confirmar');
      if (a.fichado) throw malo('Este día ya tiene marcación real, no hace falta confirmar');
      await this.asignaciones.confirmarSinFichaje(tx, id, actor.id, this.ahora());
      return { status: 'ok' as const };
    });
  }
}

/** Crea la asignación y deja su historial (accion 1, sin valor anterior). */
export async function crearConLog(
  asignaciones: TurnosAsignacionRepositorio,
  tx: LegacyEjecutor,
  idUsuario: number,
  fecha: string,
  idTipo: number,
  codigo: string,
  idActor: number,
  ahora: string,
  origen: Partial<Record<ColumnaNovedad, number>> = {},
): Promise<number> {
  const id = await asignaciones.crearAsignacion(tx, {
    idUsuario,
    fecha,
    idTipo,
    idActor,
    ahora,
    origen,
  });
  await asignaciones.registrarLog(tx, {
    idAsignacion: id,
    idUsuario,
    fecha,
    accion: 1,
    anterior: null,
    nuevo: codigo,
    idActor,
    ahora,
  });
  return id;
}
