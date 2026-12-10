import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { CalculoTurnosService, rangoValido } from './calculo-turnos.service.js';
import { type Festivos, periodo, periodoActual, semanasDelMes } from '../comun/calendario.js';
import { ddmm, diaIso, esFecha, fechasEntre, lunesDe, masDias } from '../comun/fechas.js';
import { horaValida } from '../comun/validacion.js';
import { minutosDe } from '../recargos/clasificacion.js';
import { horasDe, rango } from './horas.js';
import { detalleAJson, detalleDeJson, repartirExceso, type SemanaExceso } from './recargos.js';
import {
  type Asignacion,
  type ColumnaNovedad,
  COLUMNAS_NOVEDAD,
  type Concepto,
  type DatosConcepto,
  NOVEDADES,
  type Periodo,
  type RangoNovedad,
  TurnosRepositorio,
} from './turnos.repositorio.js';

type Cuerpo = Record<string, unknown>;

/** Códigos que pinta una novedad: vacación, incapacidad, licencia, inasistencia. */
const CODIGOS_NOVEDAD = new Set(['V', 'I', 'L', 'X']);
const NOMBRES_DIA = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa', 'Do'];
const ACCIONES = ['', 'Creado', 'Editado', 'Eliminado'];
const ETIQUETAS_MARCA: Record<number, string> = {
  1: 'Entrada',
  2: 'Salida a almuerzo',
  3: 'Retorno de almuerzo',
  4: 'Salida jornada',
  5: 'Entrada Break',
  6: 'Salida de Break',
};
const MAX_HORAS_CONCEPTO = Decimal.desdeTexto('999.99');
const MAX_HORAS_EXCESO = Decimal.desdeTexto('9999.99');

const VINCULADO = 'Este período ya está vinculado y no se puede editar';
const DE_NOVEDAD_CAMBIAR =
  'Este día viene de una vacación/incapacidad/licencia/inasistencia registrada y no se puede cambiar a mano';
const DE_NOVEDAD_ELIMINAR =
  'Este día viene de una vacación/incapacidad/licencia/inasistencia registrada y no se puede eliminar a mano';

/** 423 Locked, como RestException(423) del PHP. */
const bloqueado = (error: string) => new HttpException({ error }, 423);
const malo = (error: string) => new BadRequestException({ error });

/** !empty() de PHP. */
const lleno = (v: unknown) =>
  !(v === undefined || v === null || v === false || v === '' || v === '0' || v === 0) &&
  !(Array.isArray(v) && v.length === 0);

/** (int) de PHP sobre un valor de la petición (0 si no es un número). */
function entero(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return 0;
  const m = /^\s*[+-]?\d+/.exec(v);
  return m ? Number(m[0]) : 0;
}

const textoDe = (v: unknown) =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';

/** Número decimal de la petición (número o texto numérico); null si no lo es. */
function decimalDe(v: unknown): Decimal | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Decimal.desdeTexto(String(v)) : null;
  if (typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v)) return Decimal.desdeTexto(v);
  return null;
}

/** Primeros n caracteres (mb_substr). */
const recortar = (s: string, n: number) => Array.from(s).slice(0, n).join('');

/**
 * La columna color es VARCHAR(7): rgba(...) y #RRGGBBAA se pasan a #rrggbb; lo demás al gris por
 * defecto (_normalizarColor).
 */
export function normalizarColor(valor: unknown): string {
  const c = textoDe(valor);
  const rgb = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(c);
  if (rgb) {
    return `#${[rgb[1], rgb[2], rgb[3]]
      .map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0'))
      .join('')}`;
  }
  if (/^#[0-9a-fA-F]{6,8}$/.test(c)) return c.slice(0, 7);
  return '#E0E0E0';
}

/** Conceptos de un rol: los generales y, encima, los del rol con el mismo código (getConceptosByRol). */
export function conceptosDelRol(generales: Concepto[], delRol: Concepto[]): Concepto[] {
  const porCodigo = new Map<string, Concepto>();
  for (const c of generales) porCodigo.set(c.codigo, c);
  for (const c of delRol) porCodigo.set(c.codigo, c);
  return [...porCodigo.values()].sort((a, b) =>
    a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0,
  );
}

const hhmm5 = (v: string | null) => (v === null ? null : v.slice(0, 5));

/** Segundos entre dos 'AAAA-MM-DD HH:MM:SS' (sin zona: las dos en la misma). */
function segundos(desde: string, hasta: string): number {
  const ms = (s: string) =>
    Date.UTC(
      Number(s.slice(0, 4)),
      Number(s.slice(5, 7)) - 1,
      Number(s.slice(8, 10)),
      Number(s.slice(11, 13)),
      Number(s.slice(14, 16)),
      Number(s.slice(17, 19)),
    );
  return Math.round((ms(hasta) - ms(desde)) / 1000);
}

function semanaATexto(semana: string, s: SemanaExceso, conDias: boolean) {
  return {
    semana_inicio: semana,
    semana_fin: s.semana_fin,
    programadas: s.programadas.toString(),
    trabajadas: s.trabajadas.toString(),
    exceso: s.exceso.toString(),
    diasNoCuentan: s.diasNoCuentan,
    confirmado: s.confirmado && {
      horas: s.confirmado.horas.toString(),
      horas_calculadas: s.confirmado.horas_calculadas.toString(),
      nota: s.confirmado.nota,
      usuario: s.confirmado.usuario,
      fecha: s.confirmado.fecha,
    },
    cambio: s.cambio,
    ...(conDias
      ? {
          dias: s.dias.map((d) => ({
            fecha: d.fecha,
            horas: d.horas.toString(),
            hora_inicio: d.hora_inicio,
            hora_fin: d.hora_fin,
          })),
        }
      : {}),
  };
}

function aAsignacion(a: Asignacion) {
  const tieneSoporte =
    (a.codigo === 'V' && a.origen.fk_vacacion !== null) ||
    (a.codigo === 'I' && a.origen.fk_incapacidad !== null) ||
    (a.codigo === 'L' && a.origen.fk_licencia !== null) ||
    (a.codigo === 'X' && a.origen.fk_inasistencia !== null);
  return {
    id: a.id,
    fk_user: a.idUsuario,
    fecha: a.fecha,
    fk_turno_tipo: a.idTipo,
    codigo: a.codigo,
    color: a.color,
    horas: Decimal.desdeTexto(a.horas).toString(),
    hora_inicio: hhmm5(a.horaInicio),
    hora_fin: hhmm5(a.horaFin),
    horas_manual: a.horasManual === null ? null : Decimal.desdeTexto(a.horasManual).toString(),
    horas_manual_inicio: hhmm5(a.manualInicio),
    horas_manual_fin: hhmm5(a.manualFin),
    es_laborable: a.esLaborable,
    descripcion: a.descripcion,
    sin_soporte: CODIGOS_NOVEDAD.has(a.codigo) && !tieneSoporte,
    bloqueada: COLUMNAS_NOVEDAD.some((c) => a.origen[c] !== null),
    comentario_fichaje: a.comentarioFichaje,
    fichado: a.fichado,
    confirmado_sin_fichaje: a.confirmadoSinFichaje,
  };
}

/**
 * Registro de turnos rotativos (reemplaza TurnosApi de custom/nomina/class/api_turnos.class.php y
 * NominaTurnos): catálogo de conceptos, matriz del período con sus F y novedades automáticas,
 * asignación por celda con su historial, horas manuales, confirmación sin fichaje, exceso semanal
 * y vínculo del período. Los permisos los exige el controlador (nomina.turnos.read / .write).
 */
@Injectable()
export class TurnosService {
  constructor(
    private readonly repo: TurnosRepositorio,
    private readonly calculo: CalculoTurnosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  // ── Catálogo de conceptos ───────────────────────────────────────────────────────────────

  async roles() {
    return (await this.repo.roles(this.repo.ejecutorLectura())).map((r) => ({
      id: r.id,
      codigo: r.codigo,
      descripcion: r.descripcion,
    }));
  }

  /** Conceptos visibles para un rol, con los otros roles que usan el mismo código (listConceptos). */
  async conceptos(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const rol = lleno(c.fk_rol) ? entero(c.fk_rol) || null : null;
    const ej = this.repo.ejecutorLectura();
    const lista = conceptosDelRol(
      await this.repo.conceptos(ej, null),
      rol === null ? [] : await this.repo.conceptos(ej, rol),
    );
    const otros = await this.repo.conceptosDeRolesConCodigos(ej, [
      ...new Set(lista.map((x) => x.codigo)),
    ]);
    return lista.map((x) => {
      const actual = x.fkRol ?? rol;
      return {
        id: x.id,
        fk_rol: x.fkRol,
        codigo: x.codigo,
        horas: Decimal.desdeTexto(x.horas).toString(),
        hora_inicio: x.horaInicio,
        hora_fin: x.horaFin,
        aplica_almuerzo: x.aplicaAlmuerzo,
        hora_inicio_almuerzo: x.horaInicioAlmuerzo,
        duracion_almuerzo_min: x.duracionAlmuerzoMin,
        aplica_break: x.aplicaBreak,
        hora_inicio_break: x.horaInicioBreak,
        duracion_break_min: x.duracionBreakMin,
        es_laborable: x.esLaborable,
        descripcion: x.descripcion,
        color: x.color,
        tambien_en: otros
          .filter((o) => o.codigo === x.codigo && (actual === null || o.fkRol !== actual))
          .map((o) => ({
            rol_descripcion: o.rolDescripcion,
            horas: Decimal.desdeTexto(o.horas).toString(),
          })),
      };
    });
  }

  async crearConcepto(cuerpo: unknown): Promise<{ id: number }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const rol = lleno(c.fk_rol) ? entero(c.fk_rol) || null : null;
    const datos = datosConcepto(c);
    return this.transacciones.ejecutar(async (tx) => {
      if (rol !== null && !(await this.repo.existeRol(tx, rol))) {
        throw new NotFoundException({ error: 'El rol no existe' });
      }
      if (await this.repo.codigoExiste(tx, rol, datos.codigo, 0)) throw duplicado();
      try {
        return { id: await this.repo.crearConcepto(tx, rol, datos) };
      } catch (e) {
        throw esDuplicado(e) ? duplicado() : e;
      }
    });
  }

  async actualizarConcepto(cuerpo: unknown): Promise<{ success: true }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const id = entero(c.id);
    if (id <= 0) throw malo('id requerido');
    const datos = datosConcepto(c);
    return this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repo.concepto(tx, id, true);
      if (!actual) throw new NotFoundException({ error: 'No existe ese concepto de turno' });
      if (await this.repo.codigoExiste(tx, actual.fkRol, datos.codigo, id)) throw duplicado();
      try {
        await this.repo.actualizarConcepto(tx, id, datos);
      } catch (e) {
        throw esDuplicado(e) ? duplicado() : e;
      }
      return { success: true as const };
    });
  }

  /** Baja lógica: nunca se borra, por las asignaciones que ya lo usan. */
  async eliminarConcepto(cuerpo: unknown): Promise<{ success: true }> {
    const id = entero(((cuerpo ?? {}) as Cuerpo).id);
    if (id <= 0) throw malo('id requerido');
    return this.transacciones.ejecutar(async (tx) => {
      // Corrige Dolibarr: un id que no existe respondía éxito sin hacer nada
      if ((await this.repo.bajaConcepto(tx, id)) === 0) {
        throw new NotFoundException({ error: 'No existe ese concepto de turno' });
      }
      return { success: true as const };
    });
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
      : await this.repo.periodo(this.repo.ejecutorLectura(), inicio, fin);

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
    const asignaciones = (await this.repo.asignacionesRango(ej, inicio, fin, entorno.registro)).map(
      aAsignacion,
    );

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
    await this.repo.crearPeriodo(tx, inicio, fin, idActor);
    const estado = (await this.repo.periodo(tx, inicio, fin, true))!;
    if (estado.vinculado || (await this.repo.vinculadoParaFecha(tx, inicio))) return estado;

    const porCodigo = await this.repo.generalesPorCodigo(tx, ['F', 'V', 'I', 'L', 'X']);
    if (!porCodigo.get('F')) return estado; // sin el concepto general F no se completa nada

    const empleados = await this.repo.empleadosRotativos(tx);
    const ids = empleados.map((e) => e.id);
    await this.repo.bloquearUsuarios(tx, ids);
    const rangos = await this.rangosNovedades(tx, inicio, fin);
    const ahora = this.ahora();
    await this.quitarDiasSinRegistro(tx, inicio, fin, rangos, idActor, ahora);

    const ocupadas = await this.repo.ocupadas(tx, ids, inicio, fin);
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
        await this.crearConLog(tx, id, f, porCodigo.get(codigo)!, codigo, idActor, ahora, origen);
        ocupadas.add(`${id}|${f}`);
      }
    }
    return estado;
  }

  private async crearConLog(
    tx: LegacyEjecutor,
    idUsuario: number,
    fecha: string,
    idTipo: number,
    codigo: string,
    idActor: number,
    ahora: string,
    origen: Partial<Record<ColumnaNovedad, number>> = {},
  ): Promise<number> {
    const id = await this.repo.crearAsignacion(tx, {
      idUsuario,
      fecha,
      idTipo,
      idActor,
      ahora,
      origen,
    });
    await this.repo.registrarLog(tx, {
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

  /** Rangos de cada novedad en el período, con el fin ya inclusivo. */
  private async rangosNovedades(
    ej: LegacyEjecutor,
    inicio: string,
    fin: string,
  ): Promise<Record<ColumnaNovedad, RangoNovedad[]>> {
    const out = {} as Record<ColumnaNovedad, RangoNovedad[]>;
    for (const col of COLUMNAS_NOVEDAD) {
      const r = await this.repo.rangosNovedad(ej, col, inicio, fin);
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
    for (const a of await this.repo.conNovedadEnRango(tx, inicio, fin)) {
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
      await this.repo.baja(tx, a.id, idActor, ahora);
      await this.repo.registrarLog(tx, {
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
      const p = await this.repo.periodo(tx, inicio, fin, true);
      // Corrige Dolibarr: respondía 500
      if (!p) throw new NotFoundException({ error: 'No existe ese período' });
      await this.repo.cambiarVinculo(tx, p.id, !p.vinculado, actor.id, this.ahora());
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
      if (await this.repo.vinculadoParaFecha(tx, inicio)) throw bloqueado(VINCULADO);
      const ids = (await this.repo.empleadosRotativos(tx))
        .filter((e) => rol === null || (e.rol ?? 0) === rol)
        .map((e) => e.id);
      await this.repo.bloquearUsuarios(tx, ids);
      const ahora = this.ahora();
      const vinculada = new Map<string, boolean>();
      for (const a of await this.repo.activasDe(tx, ids, inicio, fin)) {
        if (COLUMNAS_NOVEDAD.some((col) => a.origen[col] !== null)) continue;
        if (!vinculada.has(a.fecha))
          vinculada.set(a.fecha, await this.repo.vinculadoParaFecha(tx, a.fecha));
        if (vinculada.get(a.fecha)) continue;
        await this.repo.baja(tx, a.id, actor.id, ahora);
        await this.repo.registrarLog(tx, {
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
      if (await this.repo.vinculadoParaFecha(tx, fecha)) throw bloqueado(VINCULADO);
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
      const actual = await this.repo.asignacionDelDia(tx, idUsuario, fecha);
      if (actual) {
        if (actual.idTipo === idTipo) return { id: actual.id };
        if (COLUMNAS_NOVEDAD.some((col) => actual.origen[col] !== null)) {
          throw bloqueado(DE_NOVEDAD_CAMBIAR);
        }
        await this.repo.cambiarTipo(tx, actual.id, idTipo, actor.id, ahora);
        await this.repo.registrarLog(tx, {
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
        id: await this.crearConLog(tx, idUsuario, fecha, idTipo, concepto.codigo, actor.id, ahora),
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
    if (await this.repo.vinculadoParaFecha(tx, a.fecha)) return 'vinculado';
    if (await this.repo.asignacionDelDia(tx, a.idUsuario, a.fecha)) return 'ocupada';
    const concepto = await this.repo.concepto(tx, a.idTipo);
    const ahora = this.ahora();
    const id = await this.repo.crearAsignacion(tx, { ...a, ahora });
    await this.repo.registrarLog(tx, {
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
      const a = await this.repo.asignacion(tx, id, false);
      // Corrige Dolibarr: respondía 500
      if (!a) throw new NotFoundException({ error: 'No existe ese registro' });
      if (await this.repo.vinculadoParaFecha(tx, a.fecha)) throw bloqueado(VINCULADO);
      if (COLUMNAS_NOVEDAD.some((col) => a.origen[col] !== null))
        throw bloqueado(DE_NOVEDAD_ELIMINAR);
      const ahora = this.ahora();
      await this.repo.baja(tx, id, actor.id, ahora);
      await this.repo.registrarLog(tx, {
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
    return (await this.repo.historialCelda(this.repo.ejecutorLectura(), idUsuario, fecha)).map(
      (h) => ({
        accion: h.accion,
        accion_label: ACCIONES[h.accion] ?? '',
        codigo_anterior: h.anterior,
        codigo_nuevo: h.nuevo,
        usuario: h.usuario,
        fecha_hora: h.tms,
      }),
    );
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
      if (await this.repo.vinculadoParaFecha(tx, fecha)) throw bloqueado(VINCULADO);
      const a = await this.repo.asignacionDelDia(tx, idUsuario, fecha);
      if (!a) {
        throw new NotFoundException({ error: 'No hay ningún turno asignado ese día todavía' });
      }
      let min = minutosDe(hasta) - minutosDe(desde);
      if (min <= 0) min += 1440; // cruza la medianoche
      await this.repo.horasManual(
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
      const solicitudes = await this.repo.solicitudesExtra(this.repo.ejecutorLectura(), idUsuario, [
        fecha,
        masDias(fecha, 1),
      ]);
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
      const a = await this.repo.asignacion(tx, id, entorno.registro);
      if (!a) throw new NotFoundException({ error: 'No existe ese registro' });
      if (await this.repo.vinculadoParaFecha(tx, a.fecha)) throw bloqueado('PERIODO_VINCULADO');
      if (!a.esLaborable) throw malo('Este día no es laborable, no hay nada que confirmar');
      if (a.fichado) throw malo('Este día ya tiene marcación real, no hace falta confirmar');
      await this.repo.confirmarSinFichaje(tx, id, actor.id, this.ahora());
      return { status: 'ok' as const };
    });
  }

  // ── Exceso semanal ──────────────────────────────────────────────────────────────────────

  /** Exceso de un empleado en las semanas que tocan el período (exceso-semana). */
  async excesoSemana(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const inicio = textoDe(c.inicio);
    const fin = textoDe(c.fin);
    if (idUsuario <= 0 || !inicio || !fin) throw malo('fk_user, inicio y fin son requeridos');
    rangoValido(inicio, fin);
    const entorno = await this.calculo.entorno();
    const semanas = (await this.calculo.excesoSemanal([idUsuario], inicio, fin, entorno)).get(
      idUsuario,
    );
    return {
      limite: entorno.normas.limiteSemanalEn(inicio),
      semanas: [...(semanas ?? new Map<string, SemanaExceso>())].map(([sem, s]) =>
        semanaATexto(sem, s, true),
      ),
    };
  }

  /**
   * Confirma cuántas horas del exceso semanal (más de 42 h) se pagan como extra; 0 deja registrado
   * que no se pagan (confirmar-exceso-semana). Se toman de las últimas horas trabajadas.
   */
  async confirmarExcesoSemana(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ success: true }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const semanaPedida = textoDe(c.semana_inicio);
    if (idUsuario <= 0 || !esFecha(semanaPedida) || c.horas === undefined || c.horas === null) {
      throw malo('fk_user, semana_inicio y horas son requeridos');
    }
    const pedidas = decimalDe(c.horas);
    if (!pedidas || pedidas.mayorQue(MAX_HORAS_EXCESO)) throw malo('horas debe ser un número');
    const semana = lunesDe(semanaPedida);
    const entorno = await this.calculo.entorno();
    const s = (await this.calculo.excesoSemanal([idUsuario], semana, semana, entorno))
      .get(idUsuario)
      ?.get(semana);
    if (!s || !s.exceso.mayorQue(Decimal.CERO)) {
      throw malo(`Esa semana no pasa de ${entorno.normas.limiteSemanalEn(semana)} h trabajadas`);
    }
    const horas = pedidas.redondear(2);
    if (Decimal.CERO.mayorQue(horas) || horas.mayorQue(s.exceso)) {
      throw malo(`Las horas deben estar entre 0 y ${s.exceso.toString()}`);
    }
    const festivos: Festivos = await this.calculo.festivos(semana, masDias(semana, 6));
    const detalle = repartirExceso(s.dias, horas, festivos, entorno.normas);
    const nota = recortar(textoDe(c.nota), 255);

    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearUsuarios(tx, [idUsuario]);
      // No se toca un día de un período vinculado (ni con lo nuevo ni con lo que había)
      const previo = await this.repo.detalleExceso(tx, idUsuario, semana);
      const fechas = new Set([
        ...detalle.map((d) => d.fecha),
        ...detalleDeJson(previo?.detalle ?? null).map((d) => d.fecha),
      ]);
      for (const f of fechas) {
        if (await this.repo.vinculadoParaFecha(tx, f)) {
          throw bloqueado('Esas horas caen en un período ya vinculado y no se pueden cambiar');
        }
      }
      await this.repo.guardarExceso(tx, {
        idUsuario,
        semana,
        calculadas: s.exceso.toString(),
        horas: horas.toString(),
        detalle: detalleAJson(detalle),
        nota: nota === '' ? null : nota,
        idActor: actor.id,
        ahora: this.ahora(),
      });
    });
    return { success: true };
  }

  // ── Marcaciones de integrostime ─────────────────────────────────────────────────────────

  /** Turno asignado contra marcación real, por empleado y día (informe-fichaje). */
  async informeFichaje(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    if (!c.inicio || !c.fin) throw malo('inicio y fin requeridos');
    const { inicio, fin } = rangoValido(c.inicio, c.fin);
    const ej = this.repo.ejecutorLectura();
    const asignaciones = await this.repo.asignacionesInforme(ej, inicio, fin);
    if (asignaciones.length === 0) return [];
    const ids = [...new Set(asignaciones.map((a) => a.idUsuario))];
    const entorno = await this.calculo.entorno(ej);
    const [nombres, marcas] = await Promise.all([
      this.repo.nombres(ej, ids),
      // Un día más: la salida de un turno nocturno queda con la fecha siguiente
      entorno.registro ? this.repo.marcas(ej, ids, inicio, masDias(fin, 1)) : Promise.resolve([]),
    ]);
    const porDia = new Map<string, typeof marcas>();
    for (const m of marcas) {
      const k = `${m.idUsuario}|${m.fechaHora.slice(0, 10)}`;
      porDia.set(k, [...(porDia.get(k) ?? []), m]);
    }
    return asignaciones.map((a) => {
      const hoy = porDia.get(`${a.idUsuario}|${a.fecha}`) ?? [];
      const manana = porDia.get(`${a.idUsuario}|${masDias(a.fecha, 1)}`) ?? [];
      const entrada = hoy.find((m) => m.tipo === 1)?.fechaHora ?? null;
      let salida: string | null = null;
      for (const m of hoy) {
        if (m.tipo === 4 && (!entrada || m.fechaHora > entrada)) salida = m.fechaHora;
      }
      // La salida del día siguiente es la de un turno nocturno: solo cuenta si ese día entró.
      // Corrige Dolibarr: sin entrada le asignaba al día la salida del día siguiente.
      if (entrada) salida ??= manana.find((m) => m.tipo === 4)?.fechaHora ?? null;
      const horasReales =
        entrada && salida
          ? Decimal.desdeTexto(String(segundos(entrada, salida)))
              .dividir(Decimal.desdeTexto('3600'))
              .redondear(2)
              .toString()
          : null;
      const laborable = a.esLaborable ? 1 : 0;
      return {
        fk_user: a.idUsuario,
        empleado: nombres.get(a.idUsuario) ?? `#${a.idUsuario}`,
        fecha: a.fecha,
        turno_codigo: a.codigo,
        turno_color: a.color,
        turno_desc: a.descripcion,
        es_laborable: laborable,
        entrada,
        salida,
        horas_reales: horasReales,
        coincide: laborable ? (entrada && salida ? 1 : 0) : entrada ? 0 : null,
      };
    });
  }

  /**
   * Marcaciones reales de un empleado en un día (marcaciones-dia): un solo ciclo, desde la primera
   * entrada hasta la primera salida de jornada que le sigue (con el día siguiente, por los turnos
   * nocturnos).
   */
  async marcacionesDia(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const fecha = textoDe(c.fecha);
    if (idUsuario <= 0 || !fecha) throw malo('fk_user y fecha requeridos');
    if (!esFecha(fecha)) throw malo('fecha debe ser AAAA-MM-DD');
    const ej = this.repo.ejecutorLectura();
    if (!(await this.calculo.entorno(ej)).registro) return [];
    const todas = (await this.repo.marcas(ej, [idUsuario], fecha, masDias(fecha, 1))).map((m) => ({
      tipo: m.tipo,
      tipo_label: ETIQUETAS_MARCA[m.tipo] ?? `Tipo ${m.tipo}`,
      fecha_hora: m.fechaHora,
      origen: m.origen,
      observaciones: m.observaciones,
    }));
    // Corrige Dolibarr: sin entrada ese día tomaba la del día siguiente y mostraba sus marcas
    const ini = todas.findIndex((m) => m.tipo === 1 && m.fecha_hora.startsWith(fecha));
    if (ini < 0) return todas.filter((m) => m.fecha_hora.startsWith(fecha));
    const salida = todas.findIndex((m, i) => i >= ini && m.tipo === 4);
    return todas.slice(ini, salida < 0 ? todas.length : salida + 1);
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
    const filas = await this.repo.deNovedad(tx, columna, idNovedad, fechas);
    if (filas.length === 0) return 0;
    const fs = filas.map((f) => f.fecha).sort();
    const festivos = await this.calculo.festivos(fs[0], fs[fs.length - 1], tx);
    const ahora = this.ahora();
    for (const o of filas) {
      const aF = idF > 0 && festivos.esFestivoODomingo(o.fecha);
      if (aF) await this.repo.pasarAF(tx, o.id, idF, idActor, ahora);
      else await this.repo.baja(tx, o.id, idActor, ahora);
      await this.repo.registrarLog(tx, {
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
    const n = await this.repo.novedad(tx, columna, idNovedad);
    if (!n) {
      await this.liberarNovedad(tx, columna, idNovedad, idActor);
      return;
    }
    const cfg = NOVEDADES[columna];
    const fin = cfg.finExclusivo ? masDias(n.fin, -1) : n.fin;
    const sobran = await this.repo.fechasDeNovedadFuera(tx, columna, idNovedad, n.inicio, fin);
    if (sobran.length > 0) await this.liberarNovedad(tx, columna, idNovedad, idActor, sobran);
    if (!n.esRotativo || fin < n.inicio) return;
    const idTipo = (await this.repo.generalesPorCodigo(tx, [cfg.codigo])).get(cfg.codigo);
    if (!idTipo) return;
    await this.repo.bloquearUsuarios(tx, [n.idUsuario]);
    const ocupadas = await this.repo.ocupadas(tx, [n.idUsuario], n.inicio, fin);
    const ahora = this.ahora();
    for (const f of fechasEntre(n.inicio, fin)) {
      if (ocupadas.has(`${n.idUsuario}|${f}`)) continue;
      await this.crearConLog(tx, n.idUsuario, f, idTipo, cfg.codigo, idActor, ahora, {
        [columna]: idNovedad,
      });
    }
  }
}

function buscarRango(rangos: RangoNovedad[], idUsuario: number, fecha: string) {
  return rangos.find((r) => r.idUsuario === idUsuario && fecha >= r.inicio && fecha <= r.fin);
}

const duplicado = () =>
  new ConflictException({ error: 'Ya existe un concepto con ese código en este alcance' });

const esDuplicado = (e: unknown) =>
  typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ER_DUP_ENTRY';

/** anio y mes de la petición (mes 1–12). `exigir`: si faltan, 400; si no, null. */
function anioMes(c: Cuerpo, exigir: boolean): { anio: number; mes: number } | null {
  if (!lleno(c.anio) || !lleno(c.mes)) {
    if (exigir) throw malo('anio y mes requeridos');
    return null;
  }
  const anio = entero(c.anio);
  const mes = entero(c.mes);
  if (anio < 1900 || anio > 9999 || mes < 1 || mes > 12) throw malo('anio o mes inválido');
  return { anio, mes };
}

/** Datos de un concepto de turno validados (add-concepto / update-concepto). */
function datosConcepto(c: Cuerpo): DatosConcepto {
  const codigo = textoDe(c.codigo);
  if (codigo === '') throw malo('El código es obligatorio');
  if (Array.from(codigo).length > 10) throw malo('El código no puede pasar de 10 caracteres');
  const horas =
    c.horas === undefined || c.horas === null || c.horas === '' ? Decimal.CERO : decimalDe(c.horas);
  if (
    !horas ||
    Decimal.CERO.mayorQue(horas) ||
    horas.mayorQue(MAX_HORAS_CONCEPTO) ||
    horas.redondear(2).toString() !== horas.toString()
  ) {
    throw malo('horas debe ser un número entre 0 y 999.99 con hasta 2 decimales');
  }
  const descripcion = textoDe(c.descripcion);
  if (Array.from(descripcion).length > 100)
    throw malo('La descripción no puede pasar de 100 caracteres');
  const hora = (v: unknown, nombre: string) => {
    if (!lleno(v)) return null;
    const h = horaValida(v);
    if (!h) throw malo(`${nombre} debe ser una hora HH:MM`);
    return h;
  };
  const minutos = (v: unknown, nombre: string) => {
    if (!lleno(v)) return null;
    const n = decimalDe(v);
    const s = n?.toString() ?? '';
    if (!/^\d+$/.test(s) || Number(s) < 1 || Number(s) > 32767) {
      throw malo(`${nombre} debe ser un número de minutos`);
    }
    return Number(s);
  };
  const aplicaAlmuerzo = lleno(c.aplica_almuerzo);
  const aplicaBreak = lleno(c.aplica_break);
  return {
    codigo,
    horas: horas.toString(),
    horaInicio: hora(c.hora_inicio, 'hora_inicio'),
    horaFin: hora(c.hora_fin, 'hora_fin'),
    aplicaAlmuerzo,
    horaInicioAlmuerzo: aplicaAlmuerzo
      ? hora(c.hora_inicio_almuerzo, 'hora_inicio_almuerzo')
      : null,
    duracionAlmuerzoMin: aplicaAlmuerzo
      ? minutos(c.duracion_almuerzo_min, 'duracion_almuerzo_min')
      : null,
    aplicaBreak,
    horaInicioBreak: aplicaBreak ? hora(c.hora_inicio_break, 'hora_inicio_break') : null,
    duracionBreakMin: aplicaBreak ? minutos(c.duracion_break_min, 'duracion_break_min') : null,
    esLaborable: 'es_laborable' in c ? lleno(c.es_laborable) : true,
    descripcion,
    color: normalizarColor(c.color ?? '#E0E0E0'),
  };
}
