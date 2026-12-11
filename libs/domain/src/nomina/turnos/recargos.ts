import { Decimal } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import { diaSemana } from '../comun/fechas.js';
import type { JornadaEmpleado } from '../comun/jornada-laboral.js';
import type { NovedadesPorDia } from '../comun/novedades-dia.js';
import {
  type ContextoClasificacion,
  clasificarIntervalo,
  horasPorCategoria,
  intervaloAbs,
  type ModoHora,
  type OpcionesTramo,
  type RangoTrabajado,
  type Segmento,
  type VentanaNocturna,
} from '../recargos/index.js';
import type { Categoria } from '../recargos/tipos.js';
import { restar, sumaMin, type Tramo } from './horas.js';

/**
 * Horas que Turnos le pasa al liquidador (recargos-rotativos): recargo nocturno/dominical del
 * turno normal, horas extra aprobadas, horas manuales y exceso semanal confirmado. Funciones
 * puras sobre lo que leen los repositorios (nomina_turnos.class.php, nomina_horas_extra.class.php,
 * nomina_jornada.class.php). Todas las horas con Decimal y 2 decimales, como los round() del PHP.
 *
 * La clasificación (qué minuto es nocturno, dominical, ordinario o extra) es la única de
 * `nomina/recargos` (docs/nomina-reglas-horas-extra.md); acá solo se decide qué rangos entran y con
 * qué modo.
 */

/**
 * Jornada máxima semanal que usa Turnos por omisión: 42 h fijas, como el PHP. La ley (2101 de 2021)
 * la baja por fechas (44 h hasta el 14/07/2026); con `OpcionesRecargos.limiteSemanalPorFecha` se
 * toma la de la ley de cada semana (`recargos.jornadaSemanalLegal`).
 */
export const LIMITE_HORAS_SEMANAL = 42;
export const TOLERANCIA = Decimal.desdeTexto('0.001');

/** Las 6 categorías de horas que no son recargo nocturno ordinario (vocabulario de nomina/recargos). */
export type TipoHora = Exclude<Categoria, 'nocturna'>;

export type HorasPorTipo = Partial<Record<TipoHora, Decimal>>;

/**
 * Opciones de las reglas que la ley cambió y que el equipo todavía no decidió aplicar
 * (docs/pendientes-equipo.md). Por omisión, todas dan lo mismo que el PHP.
 */
export interface OpcionesRecargos {
  /**
   * false (por omisión, como el PHP): todo el rango toma la fecha de la celda (un turno del sábado
   * de 22:00 a 06:00 no tiene horas dominicales). true: se parte en la medianoche.
   */
  cortePorDia: boolean;
  /**
   * false (por omisión): ventana nocturna y horas del mes de la configuración (HORA_NOCTURNA_*,
   * HORAS_MES, con 21–6 y 240 si no están). true: las de la ley en cada fecha (19:00 desde el
   * 25/12/2025, horas del mes por la Ley 2101), aunque la configuración diga otra cosa.
   */
  normasLegalesPorFecha: boolean;
  /** false (por omisión): límite semanal de 42 h fijo. true: el de la Ley 2101 en cada semana. */
  limiteSemanalPorFecha: boolean;
}

export const OPCIONES_RECARGOS_LEGADO: Readonly<OpcionesRecargos> = {
  cortePorDia: false,
  normasLegalesPorFecha: false,
  limiteSemanalPorFecha: false,
};

/** Normas que Turnos necesita en cada fecha (de `recargos.normasEn`, ya con las opciones). */
export interface NormasTurnos {
  nocheEn: (fecha: string) => VentanaNocturna;
  /** HORAS_MES / 30 en minutos: jornada diaria de un descanso trabajado. */
  jornadaDiariaMinEn: (fecha: string) => number;
  /** Jornada máxima semanal de la semana que empieza ese lunes. */
  limiteSemanalEn: (lunes: string) => number;
  cortePorDia: boolean;
}

/** Normas fijas: una ventana nocturna y una jornada para todas las fechas (pruebas y legado). */
export function normasFijas(
  noche: VentanaNocturna,
  jornadaDiariaMin = 480,
  limiteSemanal = LIMITE_HORAS_SEMANAL,
): NormasTurnos {
  return {
    nocheEn: () => noche,
    jornadaDiariaMinEn: () => jornadaDiariaMin,
    limiteSemanalEn: () => limiteSemanal,
    cortePorDia: false,
  };
}

export const cero = () => Decimal.CERO;
export const maxCero = (d: Decimal) => (Decimal.CERO.mayorQue(d) ? Decimal.CERO : d);
export const minimo = (a: Decimal, b: Decimal) => (a.mayorQue(b) ? b : a);
export const sumar = (m: HorasPorTipo, tipo: TipoHora, h: Decimal) => {
  m[tipo] = (m[tipo] ?? Decimal.CERO).sumar(h);
};
export const clave = (idUsuario: number, fecha: string) => `${idUsuario}|${fecha}`;

export const contexto = (festivos: Festivos, normas: NormasTurnos): ContextoClasificacion => ({
  calendario: festivos,
  nocheEn: normas.nocheEn,
  cortePorDia: normas.cortePorDia,
});

/** Horas por categoría de unos segmentos (cada categoría redondeada una vez). */
export function porCategoria(
  segmentos: readonly Segmento[],
  horasPagadas?: Decimal,
  incluir: (s: { modo: ModoHora }) => boolean = () => true,
): Partial<Record<Categoria, Decimal>> {
  const out: Partial<Record<Categoria, Decimal>> = {};
  for (const h of horasPorCategoria(segmentos, horasPagadas)) {
    if (h.categoria === null || !incluir(h) || !h.horas.mayorQue(Decimal.CERO)) continue;
    out[h.categoria] = (out[h.categoria] ?? Decimal.CERO).sumar(h.horas);
  }
  return out;
}

/** Clasifica un rango con un modo; con `horasPagadas`, las reparte en proporción a los minutos. */
function clasificar(
  r: RangoTrabajado,
  modo: ModoHora,
  ctx: ContextoClasificacion,
  horasPagadas?: Decimal,
  opciones: OpcionesTramo = {},
): Partial<Record<Categoria, Decimal>> {
  const [a, b] = intervaloAbs(r);
  return porCategoria(clasificarIntervalo(a, b, r.fecha, modo, ctx, opciones), horasPagadas);
}

// ── Recargo nocturno/dominical automático del turno (getRecargosRotativo) ──────────────────

/** Un turno laborable asignado, con las marcas de entrada/salida de ese día. */
export interface DiaTurno {
  idUsuario: number;
  fecha: string;
  confirmadoSinFichaje: boolean;
  horaInicio: string | null;
  horaFin: string | null;
  /** Horas del concepto, texto decimal. */
  horas: string;
  /** Tipos de marca distintos entre entrada (1) y salida (4): 2 = fichó completo. */
  marcas: number;
}

export interface RecargoTurno {
  nocturna: Decimal;
  dominical: Decimal;
  dominicalNocturna: Decimal;
  diasSinConfirmar: number;
}

export interface ContextoRecargos {
  /** integrostime activo: un día solo cuenta si fichó completo (o se confirmó a mano). */
  exigirFicho: boolean;
  /** NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE: avisa los días sin marcación ni confirmación. */
  exigirConfirmacion: boolean;
  normas: NormasTurnos;
  festivos: Festivos;
  novedades: NovedadesPorDia;
  /** Horas del exceso semanal confirmado por empleado|fecha: reemplazan al recargo del turno. */
  exceso: ReadonlyMap<string, HorasPorTipo>;
}

/** El turno trabaja ese día: sin novedad y, con integrostime, fichó completo o se confirmó. */
const turnoTrabajado = (
  o: DiaTurno,
  ctx: Pick<ContextoRecargos, 'exigirFicho' | 'novedades'>,
): boolean =>
  o.horaInicio !== null &&
  o.horaFin !== null &&
  !ctx.novedades.noTrabajado(o.idUsuario, o.fecha) &&
  // Corrige Dolibarr: un día confirmado a mano sin fichaje tampoco pagaba su recargo con
  // integrostime activo, aunque el exceso semanal sí lo contaba como trabajado.
  !(ctx.exigirFicho && o.marcas < 2 && !o.confirmadoSinFichaje);

/**
 * Recargo de las horas del turno normal de los rotativos: son horas ordinarias (las paga el
 * salario), así que solo llevan el recargo nocturno y, en domingo o festivo, el dominical. `filas`
 * son solo turnos laborables con horario. Las horas del exceso semanal confirmado de ese día dejan
 * de ser ordinarias (se pagan como extra) y se descuentan de su misma categoría.
 */
export function recargosTurnos(
  filas: readonly DiaTurno[],
  ctx: ContextoRecargos,
): Map<number, RecargoTurno> {
  const clas = contexto(ctx.festivos, ctx.normas);
  const out = new Map<number, RecargoTurno>();
  for (const o of filas) {
    let r = out.get(o.idUsuario);
    if (!r) {
      r = { nocturna: cero(), dominical: cero(), dominicalNocturna: cero(), diasSinConfirmar: 0 };
      out.set(o.idUsuario, r);
    }
    if (o.horaInicio === null || o.horaFin === null) continue;
    if (ctx.novedades.noTrabajado(o.idUsuario, o.fecha)) continue;
    const fichoCompleto = o.marcas >= 2;
    if (ctx.exigirConfirmacion && !fichoCompleto && !o.confirmadoSinFichaje) r.diasSinConfirmar++;
    if (!turnoTrabajado(o, ctx)) continue;

    const h = clasificar(
      { fecha: o.fecha, desde: o.horaInicio.slice(0, 5), hasta: o.horaFin.slice(0, 5) },
      'ordinaria',
      clas,
      Decimal.desdeTexto(o.horas),
    );
    const ex = ctx.exceso.get(clave(o.idUsuario, o.fecha)) ?? {};
    // Cada hora del exceso viene de la misma categoría del turno: extra nocturna ← recargo
    // nocturno, extra dominical ← dominical (la porción diurna ordinaria no tenía recargo)
    const menos = (horas: Decimal | undefined, exceso: Decimal | undefined) =>
      maxCero((horas ?? Decimal.CERO).restar(exceso ?? Decimal.CERO).redondear(2));
    r.nocturna = r.nocturna.sumar(menos(h.nocturna, ex.extraNocturna));
    r.dominical = r.dominical.sumar(menos(h.dominical, ex.dominicalExtra));
    r.dominicalNocturna = r.dominicalNocturna.sumar(
      menos(h.dominicalNocturna, ex.dominicalExtraNocturna),
    );
  }
  return out;
}

/** Rango del turno que sí se trabajó, para no pagar dos veces lo que ya paga el salario. */
export function rangosTurnoTrabajado(
  filas: readonly DiaTurno[],
  ctx: Pick<ContextoRecargos, 'exigirFicho' | 'novedades'>,
): Map<number, Array<[number, number]>> {
  const out = new Map<number, Array<[number, number]>>();
  for (const o of filas) {
    if (!turnoTrabajado(o, ctx) || o.horaInicio === null || o.horaFin === null) continue;
    const lista = out.get(o.idUsuario) ?? [];
    out.set(o.idUsuario, lista);
    lista.push(
      intervaloAbs({
        fecha: o.fecha,
        desde: o.horaInicio.slice(0, 5),
        hasta: o.horaFin.slice(0, 5),
      }),
    );
  }
  return out;
}

// ── Horas extra aprobadas de integrostime (getExtraAprobadaClasificada) ────────────────────

export interface ExtraAprobada {
  idUsuario: number;
  fecha: string;
  desde: string;
  hasta: string;
  /** horas_aprobadas, texto decimal. */
  horas: string;
}

/**
 * Horas extra aprobadas de integrostime clasificadas (getExtraAprobadaClasificada): son trabajo
 * suplementario, así que van como extra diurna / nocturna, dominical si el día es domingo o festivo.
 *
 * Corrige Dolibarr: lo que la solicitud aprobada tenga dentro del turno trabajado del rotativo ya
 * lo paga el salario (y el recargo del turno), y el PHP lo pagaba otra vez como hora extra. Ahora
 * esos minutos se quitan y las horas aprobadas se reducen en la misma proporción
 * (precedencia turno > aprobada de `recargos.consolidar`). Sin cruce el resultado es el de siempre.
 */
export function clasificarExtraAprobada(
  filas: readonly ExtraAprobada[],
  festivos: Festivos,
  normas: NormasTurnos,
  turnos: ReadonlyMap<number, ReadonlyArray<readonly [number, number]>> = new Map(),
): Map<number, HorasPorTipo> {
  const clas = contexto(festivos, normas);
  const out = new Map<number, HorasPorTipo>();
  for (const o of filas) {
    const m = out.get(o.idUsuario) ?? {
      diurna: cero(),
      extraNocturna: cero(),
      dominicalExtra: cero(),
      dominicalExtraNocturna: cero(),
    };
    out.set(o.idUsuario, m);
    const r = { fecha: o.fecha, desde: o.desde.slice(0, 5), hasta: o.hasta.slice(0, 5) };
    const [a, b] = intervaloAbs(r);
    let quedan: Tramo[] = [[a, b]];
    for (const [x, y] of turnos.get(o.idUsuario) ?? []) quedan = restar(quedan, x, y);
    const libres = sumaMin(quedan);
    const aprobadas = Decimal.desdeTexto(o.horas);
    let h: Partial<Record<Categoria, Decimal>>;
    if (libres === b - a) {
      h = clasificar(r, 'suplementaria', clas, aprobadas);
    } else if (libres === 0) {
      continue;
    } else {
      const pagadas = aprobadas
        .multiplicar(Decimal.desdeTexto(String(libres)))
        .dividir(Decimal.desdeTexto(String(b - a)))
        .redondear(2);
      h = porCategoria(
        quedan.flatMap(([x, y]) => clasificarIntervalo(x, y, o.fecha, 'suplementaria', clas)),
        pagadas,
      );
    }
    for (const [cat, v] of Object.entries(h) as Array<[Categoria, Decimal]>) {
      if (cat !== 'nocturna') sumar(m, cat, v);
    }
  }
  return out;
}

// ── Domingos y festivos dentro de la jornada (getDominicalesEnJornada) ─────────────────────

export interface DominicalJornada {
  defecto: boolean;
  fuente: string;
  dias: Record<string, boolean>;
  /** Por qué cada domingo o festivo es (o no) de su jornada, para explicárselo al usuario. */
  motivos: Record<string, string>;
}

const NOMBRES_DIA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/**
 * Si cada domingo/festivo del período es parte de la jornada de cada empleado: decide si sus horas
 * dominicales dentro de la jornada pagan solo el recargo o hora + recargo. Gana el horario laboral
 * (franjas propias o perfil), luego los turnos del rotativo, luego la semana hábil.
 */
export function dominicalesEnJornada(
  ids: readonly number[],
  empleados: ReadonlyMap<number, JornadaEmpleado>,
  horario: ReadonlyMap<number, ReadonlySet<number>>,
  turnosDia: ReadonlyMap<number, ReadonlyMap<string, boolean>>,
  fechas: readonly string[],
  festivos: Festivos,
  /** Código y nombre del turno asignado por empleado y día ("F - Descanso"). */
  turnoNombre: ReadonlyMap<number, ReadonlyMap<string, string>> = new Map(),
): Map<number, DominicalJornada> {
  const domFest = fechas.filter((f) => festivos.esFestivoODomingo(f));
  const out = new Map<number, DominicalJornada>();
  for (const id of ids) {
    const o = empleados.get(id);
    const sh = o?.semanaHabil ?? 1;
    const dd = o?.diaDescanso ?? null;
    const dias = horario.get(id);
    let domingo: boolean;
    let fuente: string;
    if (dias && dias.size > 0) {
      domingo = dias.has(0);
      fuente = domingo
        ? 'Su horario laboral incluye el domingo'
        : 'Su horario laboral no incluye el domingo';
    } else if (o?.esRotativo) {
      domingo = true;
      fuente = 'Empleado rotativo: el domingo hace parte de sus turnos';
    } else if (sh === 3) {
      domingo = dd !== 0;
      fuente =
        dd === null
          ? 'Jornada de lunes a domingo (sin día de descanso fijo definido)'
          : `Jornada de lunes a domingo con descanso el ${NOMBRES_DIA[dd] ?? ''}`;
    } else if (sh === 4 || sh === 5) {
      domingo = true;
      fuente =
        sh === 4
          ? 'Jornada completa (trabaja también los festivos)'
          : 'Jornada completa (descansa los festivos)';
    } else {
      domingo = false;
      fuente =
        sh === 2
          ? 'Jornada de lunes a viernes: el domingo es su descanso'
          : 'Jornada de lunes a sábado: el domingo es su descanso';
    }
    const porDia: Record<string, boolean> = {};
    const motivos: Record<string, string> = {};
    const turnos = turnosDia.get(id);
    const nombres = turnoNombre.get(id);
    for (const f of domFest) {
      const t = turnos?.get(f);
      if (t !== undefined) {
        porDia[f] = t;
        const nom = nombres?.get(f) ?? '';
        motivos[f] =
          'tiene asignado el turno ' +
          (nom !== '' ? `"${nom}"` : '') +
          (t ? ', que es laborable' : ', que es de descanso (no laborable)');
      } else if (diaSemana(f) === 0) {
        porDia[f] = domingo;
        motivos[f] =
          o?.esRotativo && !(dias && dias.size > 0)
            ? 'es rotativo y ese día no tiene turno asignado; se toma como parte de su jornada'
            : fuente.charAt(0).toLowerCase() + fuente.slice(1);
      } else {
        porDia[f] = sh === 4;
        motivos[f] =
          sh === 4 ? 'su jornada incluye los festivos' : 'su jornada no incluye los festivos';
      }
    }
    out.set(id, { defecto: domingo, fuente, dias: porDia, motivos });
  }
  return out;
}
