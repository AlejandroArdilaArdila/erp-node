import { Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { CalculoTurnosService, rangoValido } from './calculo-turnos.service.js';
import { periodo, periodoActual, semanasDelMes } from '../comun/calendario.js';
import { ddmm, diaIso, fechasEntre, masDias } from '../comun/fechas.js';
import { TurnosRepositorio } from './turnos.repositorio.js';
import {
  type ColumnaNovedad,
  COLUMNAS_NOVEDAD,
  NOVEDADES,
  type Periodo,
  type RangoNovedad,
} from './turnos.tipos.js';
import {
  aAsignacion,
  anioMes,
  bloqueado,
  buscarRango,
  type Cuerpo,
  entero,
  lleno,
  malo,
  NOMBRES_DIA,
  semanaATexto,
  textoDe,
  VINCULADO,
} from './turnos.reglas.js';
import { TurnosAsignacionRepositorio } from './turnos-asignacion.repositorio.js';
import { TurnosPeriodoRepositorio } from './turnos-periodo.repositorio.js';
import { crearConLog } from './turnos-celdas.service.js';

/**
 * Período de turnos: matriz del período con sus F y novedades automáticas, vínculo con la
 * liquidación, limpieza, y las novedades que pintan o liberan días (las llaman vacaciones,
 * incapacidades, licencias e inasistencias).
 */
@Injectable()
export class TurnosPeriodoService {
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

  // ── Período ─────────────────────────────────────────────────────────────────────────────

  async tipoNomina(): Promise<{ tipo_nomina: number }> {
    return { tipo_nomina: (await this.calculo.entorno()).tipoNomina };
  }

  semanasMes(cuerpo: unknown) {
    const { anio, mes } = anioMes((cuerpo ?? {}) as Cuerpo, true)!;
    return semanasDelMes(anio, mes).map((s) => ({
      numero: s.numero,
      inicio: s.inicio,
      fin: s.fin,
      label: `${ddmm(s.inicio)} – ${ddmm(s.fin)}`,
    }));
  }

  /**
   * Abre el período (año/mes y subperíodo según TIPO_NOMINA, o el actual): con permiso de
   * escritura lo crea y completa F y novedades; sin él solo muestra lo que haya (abrir-periodo).
   */
  async abrirPeriodo(actor: UsuarioAutenticado, cuerpo: unknown, puedeEscribir: boolean) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const entorno = await this.calculo.entorno();
    const am = anioMes(c, false);
    let anio: number;
    let mes: number;
    let subperiodo: number | null;
    let inicio: string;
    let fin: string;
    if (am) {
      ({ anio, mes } = am);
      subperiodo =
        c.subperiodo === undefined || c.subperiodo === null ? null : entero(c.subperiodo);
      ({ inicio, fin } = periodo(entorno.tipoNomina, anio, mes, subperiodo));
    } else {
      const a = periodoActual(entorno.tipoNomina, formatearFecha(this.reloj.ahora()));
      ({ anio, mes, subperiodo, inicio, fin } = a);
    }

    const estado = puedeEscribir
      ? await this.transacciones.ejecutar((tx) => this.generarPeriodo(tx, inicio, fin, actor.id))
      : await this.periodos.periodo(this.repo.ejecutorLectura(), inicio, fin);

    const ej = this.repo.ejecutorLectura();
    const festivos = await this.calculo.festivos(inicio, fin, ej);
    const dias = fechasEntre(inicio, fin).map((f) => ({
      fecha: f,
      dow: NOMBRES_DIA[diaIso(f) - 1],
      tipo_dia: festivos.tipoDia(f),
      festivo_nombre: festivos.nombre(f),
    }));
    const empleados = (await this.repo.empleadosRotativos(ej)).map((e) => ({
      id: e.id,
      nombre: `${e.nombres} ${e.apellidos}`.trim(),
      fk_rol: e.rol,
      rol_descripcion: e.rolDescripcion,
    }));
    const asignaciones = (
      await this.asignaciones.asignacionesRango(ej, inicio, fin, entorno.registro)
    ).map(aAsignacion);

    // Semanas que pasan de 42 h (completas, aunque se salgan del período), por empleado
    const excesos: Record<string, Array<ReturnType<typeof semanaATexto>>> = {};
    const porEmpleado = await this.calculo.excesoSemanal(
      empleados.map((e) => e.id),
      inicio,
      fin,
      entorno,
    );
    for (const [id, semanas] of porEmpleado) {
      for (const [semana, s] of semanas) {
        if (
          !s.programadas.mayorQue(
            Decimal.desdeTexto(String(entorno.normas.limiteSemanalEn(semana))),
          ) &&
          !s.confirmado
        ) {
          continue;
        }
        (excesos[String(id)] ??= []).push(semanaATexto(semana, s, false));
      }
    }

    return {
      tipo_nomina: entorno.tipoNomina,
      anio,
      mes,
      subperiodo,
      periodo_inicio: inicio,
      periodo_fin: fin,
      vinculado: estado?.vinculado ?? false,
      dias,
      empleados,
      asignaciones,
      limite_horas_semanal: entorno.normas.limiteSemanalEn(inicio),
      excesos_semana: excesos,
    };
  }

  /**
   * Crea el período si no existe y completa, para cada rotativo y día vacío: incapacidad (I),
   * licencia (L), vacación (V), inasistencia (X) registradas, o F en domingo/festivo; antes quita
   * los V/I/L/X cuya novedad ya no cubre el día (generarPeriodo). Nunca pisa lo ya cargado.
   * Corrige Dolibarr: también completaba celdas vacías de un período ya vinculado.
   */
  private async generarPeriodo(
    tx: LegacyEjecutor,
    inicio: string,
    fin: string,
    idActor: number,
  ): Promise<Periodo> {
    await this.periodos.crearPeriodo(tx, inicio, fin, idActor);
    const estado = (await this.periodos.periodo(tx, inicio, fin, true))!;
    if (estado.vinculado || (await this.periodos.vinculadoParaFecha(tx, inicio))) return estado;

    const porCodigo = await this.repo.generalesPorCodigo(tx, ['F', 'V', 'I', 'L', 'X']);
    if (!porCodigo.get('F')) return estado; // sin el concepto general F no se completa nada

    const empleados = await this.repo.empleadosRotativos(tx);
    const ids = empleados.map((e) => e.id);
    await this.repo.bloquearUsuarios(tx, ids);
    const rangos = await this.rangosNovedades(tx, inicio, fin);
    const ahora = this.ahora();
    await this.quitarDiasSinRegistro(tx, inicio, fin, rangos, idActor, ahora);

    const ocupadas = await this.asignaciones.ocupadas(tx, ids, inicio, fin);
    const festivos = await this.calculo.festivos(inicio, fin, tx);
    const orden: Array<[ColumnaNovedad, string]> = [
      ['fk_incapacidad', 'I'],
      ['fk_licencia', 'L'],
      ['fk_vacacion', 'V'],
      ['fk_inasistencia', 'X'],
    ];
    for (const f of fechasEntre(inicio, fin)) {
      const domFest = festivos.esFestivoODomingo(f);
      for (const id of ids) {
        if (ocupadas.has(`${id}|${f}`)) continue;
        let codigo: string | null = null;
        let origen: Partial<Record<ColumnaNovedad, number>> = {};
        for (const [col, cod] of orden) {
          if (!porCodigo.get(cod)) continue;
          const r = buscarRango(rangos[col], id, f);
          if (r) {
            codigo = cod;
            origen = { [col]: r.id };
            break;
          }
        }
        if (!codigo && domFest) codigo = 'F';
        if (!codigo) continue;
        await crearConLog(
          this.asignaciones,
          tx,
          id,
          f,
          porCodigo.get(codigo)!,
          codigo,
          idActor,
          ahora,
          origen,
        );
        ocupadas.add(`${id}|${f}`);
      }
    }
    return estado;
  }

  /** Rangos de cada novedad en el período, con el fin ya inclusivo. */
  private async rangosNovedades(
    ej: LegacyEjecutor,
    inicio: string,
    fin: string,
  ): Promise<Record<ColumnaNovedad, RangoNovedad[]>> {
    const out = {} as Record<ColumnaNovedad, RangoNovedad[]>;
    for (const col of COLUMNAS_NOVEDAD) {
      const r = await this.asignaciones.rangosNovedad(ej, col, inicio, fin);
      out[col] = NOVEDADES[col].finExclusivo
        ? r.map((x) => ({ ...x, fin: masDias(x.fin, -1) }))
        : r;
    }
    return out;
  }

  /**
   * Da de baja los V/I/L/X autogenerados cuya novedad ya no cubre ese día (se editó o se borró),
   * para que se vuelvan a completar (_quitarDiasSinRegistro). Corrige Dolibarr: con dos novedades
   * cruzadas solo miraba la primera y quitaba (y volvía a crear) el día de la otra.
   */
  private async quitarDiasSinRegistro(
    tx: LegacyEjecutor,
    inicio: string,
    fin: string,
    rangos: Record<ColumnaNovedad, RangoNovedad[]>,
    idActor: number,
    ahora: string,
  ): Promise<void> {
    for (const a of await this.asignaciones.conNovedadEnRango(tx, inicio, fin)) {
      const col = COLUMNAS_NOVEDAD.find((c) => a.origen[c] !== null);
      if (!col) continue;
      const cubre = rangos[col].some(
        (r) =>
          r.id === a.origen[col] &&
          r.idUsuario === a.idUsuario &&
          a.fecha >= r.inicio &&
          a.fecha <= r.fin,
      );
      if (cubre) continue;
      await this.asignaciones.baja(tx, a.id, idActor, ahora);
      await this.asignaciones.registrarLog(tx, {
        idAsignacion: a.id,
        idUsuario: a.idUsuario,
        fecha: a.fecha,
        accion: 3,
        anterior: a.codigo,
        nuevo: null,
        idActor,
        ahora,
      });
    }
  }

  /** Alterna borrador ↔ vinculado de un período exacto (toggle-vinculo). */
  async cambiarVinculo(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ vinculado: boolean }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const inicio = textoDe(c.periodo_inicio);
    const fin = textoDe(c.periodo_fin);
    if (!inicio || !fin) throw malo('periodo_inicio y periodo_fin son requeridos');
    rangoValido(inicio, fin);
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.periodos.periodo(tx, inicio, fin, true);
      // Corrige Dolibarr: respondía 500
      if (!p) throw new NotFoundException({ error: 'No existe ese período' });
      await this.periodos.cambiarVinculo(tx, p.id, !p.vinculado, actor.id, this.ahora());
      return { vinculado: !p.vinculado };
    });
  }

  /**
   * Da de baja los turnos del período de un rol (o de todos) y vuelve a generar los F y las
   * novedades (limpiar-periodo). Los días que vienen de una novedad no se tocan.
   */
  async limpiarPeriodo(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ success: true }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const inicio = textoDe(c.periodo_inicio);
    const fin = textoDe(c.periodo_fin);
    const rol = lleno(c.fk_rol) ? entero(c.fk_rol) || null : null;
    if (!inicio || !fin) throw malo('periodo_inicio y periodo_fin son requeridos');
    rangoValido(inicio, fin);
    await this.transacciones.ejecutar(async (tx) => {
      if (await this.periodos.vinculadoParaFecha(tx, inicio)) throw bloqueado(VINCULADO);
      const ids = (await this.repo.empleadosRotativos(tx))
        .filter((e) => rol === null || (e.rol ?? 0) === rol)
        .map((e) => e.id);
      await this.repo.bloquearUsuarios(tx, ids);
      const ahora = this.ahora();
      const vinculada = new Map<string, boolean>();
      for (const a of await this.asignaciones.activasDe(tx, ids, inicio, fin)) {
        if (COLUMNAS_NOVEDAD.some((col) => a.origen[col] !== null)) continue;
        if (!vinculada.has(a.fecha))
          vinculada.set(a.fecha, await this.periodos.vinculadoParaFecha(tx, a.fecha));
        if (vinculada.get(a.fecha)) continue;
        await this.asignaciones.baja(tx, a.id, actor.id, ahora);
        await this.asignaciones.registrarLog(tx, {
          idAsignacion: a.id,
          idUsuario: a.idUsuario,
          fecha: a.fecha,
          accion: 3,
          anterior: a.codigo,
          nuevo: null,
          idActor: actor.id,
          ahora,
        });
      }
      await this.generarPeriodo(tx, inicio, fin, actor.id);
    });
    return { success: true };
  }

  // ── Novedades (las llaman vacaciones, incapacidades, licencias e inasistencias) ─────────

  /**
   * Quita de Turnos los días que pintó una novedad que se borra o ya no los cubre: un domingo o
   * festivo vuelve a F y los demás quedan sin turno (liberarNovedad). Va en la transacción del
   * llamador; devuelve cuántos días tocó.
   */
  async liberarNovedad(
    tx: LegacyEjecutor,
    columna: ColumnaNovedad,
    idNovedad: number,
    idActor: number,
    fechas: readonly string[] | null = null,
  ): Promise<number> {
    if (idNovedad <= 0 || (fechas && fechas.length === 0)) return 0;
    const idF = (await this.repo.generalesPorCodigo(tx, ['F'])).get('F') ?? 0;
    const filas = await this.asignaciones.deNovedad(tx, columna, idNovedad, fechas);
    if (filas.length === 0) return 0;
    const fs = filas.map((f) => f.fecha).sort();
    const festivos = await this.calculo.festivos(fs[0], fs[fs.length - 1], tx);
    const ahora = this.ahora();
    for (const o of filas) {
      const aF = idF > 0 && festivos.esFestivoODomingo(o.fecha);
      if (aF) await this.asignaciones.pasarAF(tx, o.id, idF, idActor, ahora);
      else await this.asignaciones.baja(tx, o.id, idActor, ahora);
      await this.asignaciones.registrarLog(tx, {
        idAsignacion: o.id,
        idUsuario: o.idUsuario,
        fecha: o.fecha,
        accion: aF ? 2 : 3,
        anterior: o.codigo,
        nuevo: aF ? 'F' : null,
        idActor,
        ahora,
      });
    }
    return filas.length;
  }

  /**
   * Deja los días de una novedad editada iguales a sus fechas: libera los que sobran y pinta los
   * nuevos días vacíos, solo para rotativos (sincronizarNovedad). Va en la transacción del llamador.
   */
  async sincronizarNovedad(
    tx: LegacyEjecutor,
    columna: ColumnaNovedad,
    idNovedad: number,
    idActor: number,
  ): Promise<void> {
    if (idNovedad <= 0) return;
    const n = await this.asignaciones.novedad(tx, columna, idNovedad);
    if (!n) {
      await this.liberarNovedad(tx, columna, idNovedad, idActor);
      return;
    }
    const cfg = NOVEDADES[columna];
    const fin = cfg.finExclusivo ? masDias(n.fin, -1) : n.fin;
    const sobran = await this.asignaciones.fechasDeNovedadFuera(
      tx,
      columna,
      idNovedad,
      n.inicio,
      fin,
    );
    if (sobran.length > 0) await this.liberarNovedad(tx, columna, idNovedad, idActor, sobran);
    if (!n.esRotativo || fin < n.inicio) return;
    const idTipo = (await this.repo.generalesPorCodigo(tx, [cfg.codigo])).get(cfg.codigo);
    if (!idTipo) return;
    await this.repo.bloquearUsuarios(tx, [n.idUsuario]);
    const ocupadas = await this.asignaciones.ocupadas(tx, [n.idUsuario], n.inicio, fin);
    const ahora = this.ahora();
    for (const f of fechasEntre(n.inicio, fin)) {
      if (ocupadas.has(`${n.idUsuario}|${f}`)) continue;
      await crearConLog(this.asignaciones, tx, n.idUsuario, f, idTipo, cfg.codigo, idActor, ahora, {
        [columna]: idNovedad,
      });
    }
  }
}
