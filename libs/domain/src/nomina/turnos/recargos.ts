import { Decimal } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import { ddmm, diaSemana, masDias } from '../comun/fechas.js';
import type { JornadaEmpleado } from '../comun/jornada-laboral.js';
import type { NovedadesPorDia } from '../comun/novedades-dia.js';
import {
  type ContextoClasificacion,
  clasificarIntervalo,
  diaNumero,
  horasPorCategoria,
  intervaloAbs,
  type ModoHora,
  type OpcionesTramo,
  type RangoTrabajado,
  type Segmento,
  type VentanaNocturna,
} from '../recargos/index.js';
import type { Categoria } from '../recargos/tipos.js';
import { horasDe, hhmm, minutosDeHoras, rango, restar, sumaMin, type Tramo } from './horas.js';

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
const TOLERANCIA = Decimal.desdeTexto('0.001');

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

const cero = () => Decimal.CERO;
const maxCero = (d: Decimal) => (Decimal.CERO.mayorQue(d) ? Decimal.CERO : d);
const minimo = (a: Decimal, b: Decimal) => (a.mayorQue(b) ? b : a);
const sumar = (m: HorasPorTipo, tipo: TipoHora, h: Decimal) => {
  m[tipo] = (m[tipo] ?? Decimal.CERO).sumar(h);
};
const clave = (idUsuario: number, fecha: string) => `${idUsuario}|${fecha}`;

const contexto = (festivos: Festivos, normas: NormasTurnos): ContextoClasificacion => ({
  calendario: festivos,
  nocheEn: normas.nocheEn,
  cortePorDia: normas.cortePorDia,
});

/** Horas por categoría de unos segmentos (cada categoría redondeada una vez). */
function porCategoria(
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

// ── Exceso semanal (más de 42 h) ─────────────────────────────────────────────────────────

export interface DiaTrabajado {
  fecha: string;
  horas: Decimal;
  hora_inicio: string | null;
  hora_fin: string | null;
}

export interface ConfirmacionExceso {
  idUsuario: number;
  semana: string;
  horas: string;
  horasCalculadas: string;
  nota: string | null;
  usuario: string;
  fecha: string | null;
}

export interface SemanaExceso {
  semana_fin: string;
  programadas: Decimal;
  trabajadas: Decimal;
  exceso: Decimal;
  diasNoCuentan: Array<{ fecha: string; motivo: string }>;
  confirmado: {
    horas: Decimal;
    horas_calculadas: Decimal;
    nota: string | null;
    usuario: string;
    fecha: string | null;
  } | null;
  cambio: boolean;
  dias: DiaTrabajado[];
}

/**
 * Exceso semanal por empleado y semana (getExcesoSemanal). `filas`: turnos laborables con horas,
 * ordenados por empleado y fecha. Un día cuenta como trabajado si no tiene novedad y, con
 * integrostime activo, fichó completo o se confirmó a mano.
 */
export function excesoSemanal(
  filas: readonly DiaTurno[],
  novedades: NovedadesPorDia,
  exigirFicho: boolean,
  confirmaciones: readonly ConfirmacionExceso[],
  limiteSemanalEn: (lunes: string) => number = () => LIMITE_HORAS_SEMANAL,
): Map<number, Map<string, SemanaExceso>> {
  const out = new Map<number, Map<string, SemanaExceso>>();
  for (const o of filas) {
    const sem = masDias(o.fecha, 1 - (diaSemana(o.fecha) || 7));
    let semanas = out.get(o.idUsuario);
    if (!semanas) {
      semanas = new Map();
      out.set(o.idUsuario, semanas);
    }
    let s = semanas.get(sem);
    if (!s) {
      s = {
        semana_fin: masDias(sem, 6),
        programadas: cero(),
        trabajadas: cero(),
        exceso: cero(),
        diasNoCuentan: [],
        confirmado: null,
        cambio: false,
        dias: [],
      };
      semanas.set(sem, s);
    }
    const horas = Decimal.desdeTexto(o.horas);
    s.programadas = s.programadas.sumar(horas);
    const novedad = novedades.noTrabajado(o.idUsuario, o.fecha)
      ? novedades.novedad(o.idUsuario, o.fecha)
      : null;
    if (novedad) {
      s.diasNoCuentan.push({ fecha: o.fecha, motivo: novedad.replaceAll('_', ' ') });
    } else if (exigirFicho && o.marcas < 2 && !o.confirmadoSinFichaje) {
      s.diasNoCuentan.push({ fecha: o.fecha, motivo: 'sin entrada y salida marcadas' });
    } else {
      s.trabajadas = s.trabajadas.sumar(horas);
      s.dias.push({
        fecha: o.fecha,
        horas,
        hora_inicio: o.horaInicio?.slice(0, 5) ?? null,
        hora_fin: o.horaFin?.slice(0, 5) ?? null,
      });
    }
    s.exceso = maxCero(
      s.trabajadas.restar(Decimal.desdeTexto(String(limiteSemanalEn(sem)))),
    ).redondear(2);
  }
  for (const c of confirmaciones) {
    const s = out.get(c.idUsuario)?.get(c.semana);
    if (!s) continue; // ya no hay turnos esa semana: no se muestra
    const calculadas = Decimal.desdeTexto(c.horasCalculadas);
    s.confirmado = {
      horas: Decimal.desdeTexto(c.horas),
      horas_calculadas: calculadas,
      nota: c.nota,
      usuario: c.usuario,
      fecha: c.fecha,
    };
    s.cambio = calculadas.restar(s.exceso).absoluto().mayorQue(TOLERANCIA);
  }
  return out;
}

export interface TramoExceso {
  fecha: string;
  desde: string | null;
  hasta: string | null;
  horas: Decimal;
  tipos: HorasPorTipo;
}

/**
 * Reparte las horas confirmadas desde el final del último turno de la semana hacia atrás, y
 * clasifica cada tramo por cuándo cayó: diurna/nocturna, dominical si es domingo o festivo
 * (_repartirExceso).
 */
export function repartirExceso(
  dias: readonly DiaTrabajado[],
  horas: Decimal,
  festivos: Festivos,
  normas: NormasTurnos,
): TramoExceso[] {
  const clas = contexto(festivos, normas);
  let restan = minutosDeHoras(horas);
  const out: TramoExceso[] = [];
  for (const d of [...dias].reverse()) {
    if (restan <= 0) break;
    const min = Math.min(restan, minutosDeHoras(d.horas));
    restan -= min;
    const item: TramoExceso = {
      fecha: d.fecha,
      desde: null,
      hasta: null,
      horas: horasDe(min),
      tipos: {},
    };
    if (d.hora_inicio !== null && d.hora_fin !== null) {
      const [, b] = rango(d.hora_inicio, d.hora_fin);
      item.desde = hhmm(b - min);
      item.hasta = hhmm(b);
      const base = diaNumero(d.fecha) * 1440;
      const h = porCategoria(
        clasificarIntervalo(base + b - min, base + b, d.fecha, 'suplementaria', clas),
      );
      for (const [cat, v] of Object.entries(h) as Array<[Categoria, Decimal]>) {
        if (cat !== 'nocturna') item.tipos[cat] = v;
      }
    } else if (min > 0) {
      // Sin horario no se sabe a qué hora fue: todo diurno
      item.tipos[festivos.esFestivoODomingo(d.fecha) ? 'dominicalExtra' : 'diurna'] = horasDe(min);
    }
    out.unshift(item);
  }
  return out;
}

/** El detalle como lo guarda el PHP en llx_nomina_turnos_exceso_semana.detalle (json_encode). */
export function detalleAJson(detalle: readonly TramoExceso[]): string {
  return JSON.stringify(
    detalle.map((d) => ({
      fecha: d.fecha,
      desde: d.desde,
      hasta: d.hasta,
      horas: d.horas.aNumero(),
      tipos: Object.fromEntries(Object.entries(d.tipos).map(([k, v]) => [k, v.aNumero()])),
    })),
  );
}

const TIPOS: ReadonlySet<string> = new Set([
  'diurna',
  'extraNocturna',
  'dominical',
  'dominicalNocturna',
  'dominicalExtra',
  'dominicalExtraNocturna',
]);

/** Lee el detalle guardado (lo que no se entienda se ignora). */
export function detalleDeJson(json: string | null): TramoExceso[] {
  let v: unknown;
  try {
    v = JSON.parse(json ?? '');
  } catch {
    return [];
  }
  if (!Array.isArray(v)) return [];
  const out: TramoExceso[] = [];
  for (const x of v as Array<Record<string, unknown>>) {
    if (!x || typeof x !== 'object' || typeof x.fecha !== 'string') continue;
    const tipos: HorasPorTipo = {};
    if (x.tipos && typeof x.tipos === 'object') {
      for (const [k, h] of Object.entries(x.tipos as Record<string, unknown>)) {
        if (TIPOS.has(k)) tipos[k as TipoHora] = Decimal.desdeValorPhp(h);
      }
    }
    out.push({
      fecha: x.fecha,
      desde: typeof x.desde === 'string' ? x.desde : null,
      hasta: typeof x.hasta === 'string' ? x.hasta : null,
      horas: Decimal.desdeValorPhp(x.horas),
      tipos,
    });
  }
  return out;
}

export interface ExcesoGuardado {
  idUsuario: number;
  semana: string;
  horas: string;
  horasCalculadas: string;
  detalle: string | null;
  nota: string | null;
}

export interface TramoExcesoConfirmado extends TramoExceso {
  semana_inicio: string;
  nota: string | null;
  cambio: boolean;
}

/**
 * Exceso confirmado que cae en [inicio, fin], por empleado y día (getExcesoConfirmadoPorDia). Si
 * los turnos cambiaron después de confirmar, nunca se paga más de lo que hoy pasa de 42 h.
 */
export function excesoConfirmadoPorDia(
  guardados: readonly ExcesoGuardado[],
  actual: ReadonlyMap<number, ReadonlyMap<string, SemanaExceso>>,
  inicio: string,
  fin: string,
  festivos: Festivos,
  normas: NormasTurnos,
): Map<number, TramoExcesoConfirmado[]> {
  const out = new Map<number, TramoExcesoConfirmado[]>();
  for (const o of guardados) {
    const s = actual.get(o.idUsuario)?.get(o.semana);
    if (!s || !s.exceso.mayorQue(Decimal.CERO)) continue;
    const cambio = Decimal.desdeTexto(o.horasCalculadas)
      .restar(s.exceso)
      .absoluto()
      .mayorQue(TOLERANCIA);
    const detalle = cambio
      ? repartirExceso(s.dias, minimo(Decimal.desdeTexto(o.horas), s.exceso), festivos, normas)
      : detalleDeJson(o.detalle);
    for (const d of detalle) {
      if (d.fecha < inicio || d.fecha > fin) continue;
      const lista = out.get(o.idUsuario) ?? [];
      out.set(o.idUsuario, lista);
      lista.push({ ...d, semana_inicio: o.semana, nota: o.nota, cambio });
    }
  }
  return out;
}

/** Exceso confirmado por empleado|fecha, para descontarlo del recargo del turno. */
export function excesoPorDia(
  porUsuario: ReadonlyMap<number, readonly TramoExcesoConfirmado[]>,
): Map<string, HorasPorTipo> {
  const out = new Map<string, HorasPorTipo>();
  for (const [id, dias] of porUsuario) {
    for (const d of dias) out.set(clave(id, d.fecha), d.tipos);
  }
  return out;
}

// ── Horas manuales de la matriz (getHorasManualesClasificadas) ─────────────────────────────

export interface DiaManual {
  idUsuario: number;
  fecha: string;
  manualInicio: string;
  manualFin: string;
  codigo: string;
  esLaborable: boolean;
  /** Horas del concepto, texto decimal. */
  horas: string;
  horaInicio: string | null;
  horaFin: string | null;
  diaDescanso: number | null;
}

export interface DetalleManual {
  fecha: string;
  codigo: string;
  desde: string;
  hasta: string;
  horas: Decimal;
  tipos: HorasPorTipo;
  notas: string[];
}

export interface ManualesEmpleado {
  horas: Record<TipoHora, Decimal>;
  detalle: DetalleManual[];
  cubiertasPorExtra: Decimal;
}

const vacio = (): Record<TipoHora, Decimal> => ({
  diurna: cero(),
  extraNocturna: cero(),
  dominical: cero(),
  dominicalNocturna: cero(),
  dominicalExtra: cero(),
  dominicalExtraNocturna: cero(),
});

/**
 * Horas manuales clasificadas para nómina, sin pagar dos veces: en un turno laborable solo es
 * extra lo que cae fuera del turno (o lo que pasa de sus horas si no tiene horario); un descanso
 * en domingo, festivo o en su día de descanso pactado paga dominical hasta la jornada diaria y lo
 * demás extra dominical; otro descanso es todo trabajo suplementario. Lo que se cruce con una
 * hora extra aprobada se descuenta. Se suma el exceso semanal confirmado.
 */
export function clasificarHorasManuales(
  filas: readonly DiaManual[],
  aprobadas: ReadonlyArray<{ idUsuario: number; fecha: string; desde: string; hasta: string }>,
  excesos: ReadonlyMap<number, readonly TramoExcesoConfirmado[]>,
  ctx: { festivos: Festivos; normas: NormasTurnos },
): Map<number, ManualesEmpleado> {
  const clas = contexto(ctx.festivos, ctx.normas);
  const out = new Map<number, ManualesEmpleado>();
  if (filas.length === 0 && excesos.size === 0) return out;
  const de = (id: number) => {
    let e = out.get(id);
    if (!e) {
      e = { horas: vacio(), detalle: [], cubiertasPorExtra: cero() };
      out.set(id, e);
    }
    return e;
  };
  const aprobadasPorDia = new Map<string, Tramo[]>();
  for (const a of aprobadas) {
    const k = clave(a.idUsuario, a.fecha);
    aprobadasPorDia.set(k, [...(aprobadasPorDia.get(k) ?? []), rango(a.desde, a.hasta)]);
  }

  for (const o of filas) {
    const e = de(o.idUsuario);
    let tramos: Tramo[] = [rango(o.manualInicio, o.manualFin)];
    const dia: DetalleManual = {
      fecha: o.fecha,
      codigo: o.codigo,
      desde: o.manualInicio.slice(0, 5),
      hasta: o.manualFin.slice(0, 5),
      horas: horasDe(sumaMin(tramos)),
      tipos: {},
      notas: [],
    };

    const antes = sumaMin(tramos);
    for (const [f, offset] of [
      [o.fecha, 0],
      [masDias(o.fecha, 1), 1440],
    ] as const) {
      for (const [a, b] of aprobadasPorDia.get(clave(o.idUsuario, f)) ?? []) {
        tramos = restar(tramos, a + offset, b + offset);
      }
    }
    const cubiertas = horasDe(antes - sumaMin(tramos));
    if (cubiertas.mayorQue(Decimal.CERO)) {
      e.cubiertasPorExtra = e.cubiertasPorExtra.sumar(cubiertas);
      dia.notas.push(`${cubiertas.toString()} h ya se pagan como hora extra aprobada`);
    }

    // Las primeras `ordinario` horas del día van con `modoInicial` (ordinarias de un turno sin
    // horario: no se pagan aparte; descanso trabajado: dominical hora + recargo) y el resto es
    // trabajo suplementario. Las categorías las pone nomina/recargos.
    const domFest = ctx.festivos.esFestivoODomingo(o.fecha);
    const pactado = o.diaDescanso !== null && o.diaDescanso === diaSemana(o.fecha);
    let ordinario = 0;
    let modoInicial: ModoHora = 'ordinaria';
    let diaDescanso = false;
    if (o.esLaborable) {
      if (o.horaInicio !== null && o.horaFin !== null) {
        const [ti, tf] = rango(o.horaInicio, o.horaFin);
        const previo = sumaMin(tramos);
        tramos = restar(tramos, ti, tf);
        if (previo > sumaMin(tramos)) {
          dia.notas.push(
            `las horas dentro del turno (${o.horaInicio.slice(0, 5)}–${o.horaFin.slice(0, 5)}) ya las paga el salario`,
          );
        }
      } else {
        const h = Decimal.desdeTexto(o.horas);
        ordinario = minutosDeHoras(h);
        dia.notas.push(`las primeras ${h.toString()} h son la jornada del turno`);
      }
    } else if (domFest || pactado) {
      ordinario = ctx.normas.jornadaDiariaMinEn(o.fecha);
      modoInicial = 'descanso';
      diaDescanso = pactado;
    } else {
      dia.notas.push(
        'día de descanso que no es domingo, festivo ni su descanso pactado: trabajo suplementario',
      );
    }

    tramos.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const base = diaNumero(o.fecha) * 1440;
    let usado = 0;
    for (const [a, b] of tramos) {
      const iniciales = Math.max(0, ordinario - usado);
      const h = porCategoria(
        clasificarIntervalo(base + a, base + b, o.fecha, 'suplementaria', clas, {
          ...(iniciales > 0 ? { iniciales: { modo: modoInicial, minutos: iniciales } } : {}),
          ...(diaDescanso ? { diaDescanso: true } : {}),
        }),
        undefined,
        // Las horas ordinarias de un turno laborable no se pagan aparte
        (x) => x.modo !== 'ordinaria',
      );
      for (const [cat, v] of Object.entries(h) as Array<[Categoria, Decimal]>) {
        if (cat === 'nocturna') continue;
        e.horas[cat] = e.horas[cat].sumar(v);
        sumar(dia.tipos, cat, v);
      }
      usado += b - a;
    }
    e.detalle.push(dia);
  }

  for (const [id, dias] of excesos) {
    const e = de(id);
    for (const d of dias) {
      for (const [tipo, h] of Object.entries(d.tipos) as Array<[TipoHora, Decimal]>) {
        e.horas[tipo] = e.horas[tipo].sumar(h);
      }
      const notas = [
        `semana del ${ddmm(d.semana_inicio)}: pasó de ${ctx.normas.limiteSemanalEn(d.semana_inicio)} h, confirmado en Turnos`,
      ];
      if (d.cambio) {
        notas.push(
          `los turnos cambiaron después de confirmar: se pagan solo las horas que hoy pasan de ${ctx.normas.limiteSemanalEn(d.semana_inicio)} h; vuelve a confirmar en Turnos`,
        );
      }
      if (d.nota) notas.push(d.nota);
      e.detalle.push({
        fecha: d.fecha,
        codigo: 'Exceso semanal',
        desde: d.desde ?? '',
        hasta: d.hasta ?? '',
        horas: d.horas,
        tipos: d.tipos,
        notas,
      });
    }
    e.detalle.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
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
