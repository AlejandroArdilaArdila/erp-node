import { Decimal } from '@erp/shared';
import type { VentanaNocturna } from './normas.js';
import { type Categoria, categoriaDe, type ModoHora } from './tipos.js';

/**
 * Clasificación única de un rango trabajado en las 7 categorías (docs/nomina-reglas-horas-extra.md
 * §3). Reemplaza las copias que había: `autoTipoHE` (nomina2.js, por la hora de inicio),
 * `minutosEnVentanaNocturna` + `partirNoche` (turnos), `getExtraAprobadaClasificada` y el reparto
 * de `getHorasManualesClasificadas`.
 *
 * Reglas:
 * 1. Cada minuto es nocturno o diurno según la ventana nocturna del día en que cae.
 * 2. Un minuto es dominical si cae en domingo o festivo (art. 179 CST), sin importar la semana
 *    hábil del empleado. El día de descanso pactado solo cuenta como dominical cuando la hora es de
 *    `descanso` (el empleado trabajó su día de descanso obligatorio).
 * 3. Por defecto un rango que cruza la medianoche se parte por día calendario: lo que cae después de
 *    las 00:00 del domingo es dominical. Con `cortePorDia: false` todo el rango toma la fecha de
 *    inicio, como hacían Turnos y las horas aprobadas en el PHP.
 */

export interface Calendario {
  /** true si la fecha (AAAA-MM-DD) es festivo nacional (llx_festivos_anios). */
  esFestivo(fecha: string): boolean;
}

export interface ContextoClasificacion {
  calendario: Calendario;
  /** Ventana nocturna vigente en una fecha (`normasEn(fecha).noche`). */
  nocheEn: (fecha: string) => VentanaNocturna;
  /** true (por defecto): parte el rango en la medianoche. false: todo con la fecha de inicio. */
  cortePorDia?: boolean;
}

/** Rango trabajado; si `hasta` <= `desde` cruza la medianoche. Horas HH:MM o HH:MM:SS. */
export interface RangoTrabajado {
  fecha: string;
  desde: string;
  hasta: string;
}

/** Un pedazo del rango con una sola categoría. `categoria` null = hora ordinaria diurna (la paga el salario). */
export interface Segmento {
  fecha: string;
  categoria: Categoria | null;
  /** Modo con que se clasificó (un descanso trabajado paga hora + recargo). */
  modo: ModoHora;
  minutos: number;
  /** Minuto absoluto de inicio (días desde 1970 × 1440 + minuto del día), para ordenar y cruzar. */
  inicioAbs: number;
}

const MS_DIA = 86_400_000;

/** Número de día desde 1970-01-01 de una fecha AAAA-MM-DD. */
export function diaNumero(fecha: string): number {
  const [y, m, dd] = fecha.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, dd) / MS_DIA);
}

/** AAAA-MM-DD de un número de día. */
export function fechaDeDia(n: number): string {
  return new Date(n * MS_DIA).toISOString().slice(0, 10);
}

/** 0 = domingo … 6 = sábado. */
export const diaSemana = (fecha: string): number => new Date(diaNumero(fecha) * MS_DIA).getUTCDay();

export const minutosDe = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** [inicio, fin) en minutos absolutos. */
export function intervaloAbs(r: RangoTrabajado): [number, number] {
  const base = diaNumero(r.fecha) * 1440;
  const a = base + minutosDe(r.desde);
  let b = base + minutosDe(r.hasta);
  if (b <= a) b += 1440;
  return [a, b];
}

/** Domingo o festivo. */
export function esDominicalOFestivo(fecha: string, calendario: Calendario): boolean {
  return diaSemana(fecha) === 0 || calendario.esFestivo(fecha);
}

function esNocturno(minAbs: number, ctx: ContextoClasificacion): boolean {
  const dia = Math.floor(minAbs / 1440);
  const mod = minAbs - dia * 1440;
  const v = ctx.nocheEn(fechaDeDia(dia));
  const ni = minutosDe(v.inicio);
  const nf = minutosDe(v.fin);
  return ni > nf ? mod >= ni || mod < nf : mod >= ni && mod < nf;
}

export interface OpcionesTramo {
  /** Los primeros minutos del rango van con otro modo (ej. la jornada diaria de un descanso trabajado). */
  iniciales?: { modo: ModoHora; minutos: number };
  /**
   * El día del rango es un descanso obligatorio del empleado (domingo, festivo o su día pactado):
   * todo lo trabajado ese día es dominical, también lo que pasa de la jornada (extra dominical).
   */
  diaDescanso?: boolean;
}

/**
 * Parte un intervalo absoluto [a, b) en segmentos de una sola categoría. `fechaRango` es la fecha
 * del rango, que se usa para todo si `cortePorDia` es false.
 */
export function clasificarIntervalo(
  a: number,
  b: number,
  fechaRango: string,
  modo: ModoHora,
  ctx: ContextoClasificacion,
  opciones: OpcionesTramo = {},
): Segmento[] {
  if (b <= a) return [];
  const cortePorDia = ctx.cortePorDia ?? true;
  const corteInicial = opciones.iniciales ? a + Math.max(0, opciones.iniciales.minutos) : a;
  const cortes = new Set<number>([a, b]);
  if (corteInicial > a && corteInicial < b) cortes.add(corteInicial);
  for (let dia = Math.floor(a / 1440); dia <= Math.floor((b - 1) / 1440); dia++) {
    const v = ctx.nocheEn(fechaDeDia(dia));
    for (const m of [0, minutosDe(v.inicio), minutosDe(v.fin)]) {
      const x = dia * 1440 + m;
      if (x > a && x < b) cortes.add(x);
    }
  }
  const puntos = [...cortes].sort((x, y) => x - y);
  const out: Segmento[] = [];
  for (let i = 0; i < puntos.length - 1; i++) {
    const x = puntos[i];
    const y = puntos[i + 1];
    const fecha = cortePorDia ? fechaDeDia(Math.floor(x / 1440)) : fechaRango;
    const m = x < corteInicial && opciones.iniciales ? opciones.iniciales.modo : modo;
    const dominical =
      m === 'descanso' ||
      (opciones.diaDescanso === true && fecha === fechaRango) ||
      esDominicalOFestivo(fecha, ctx.calendario);
    const categoria = categoriaDe(m, esNocturno(x, ctx), dominical);
    const ultimo = out[out.length - 1];
    if (ultimo && ultimo.categoria === categoria && ultimo.fecha === fecha && ultimo.modo === m) {
      ultimo.minutos += y - x;
    } else {
      out.push({ fecha, categoria, modo: m, minutos: y - x, inicioAbs: x });
    }
  }
  return out;
}

/** Clasifica un rango trabajado (ver reglas arriba). */
export function clasificarRango(
  rango: RangoTrabajado,
  modo: ModoHora,
  ctx: ContextoClasificacion,
  opciones: OpcionesTramo = {},
): Segmento[] {
  const [a, b] = intervaloAbs(rango);
  return clasificarIntervalo(a, b, rango.fecha, modo, ctx, opciones);
}

/** Horas con 2 decimales de unos minutos (round($min / 60, 2)). */
export const horasDeMinutos = (min: number): Decimal =>
  Decimal.desdeTexto(String(min)).dividir(Decimal.desdeTexto('60')).redondear(2);

export interface HorasSegmento {
  fecha: string;
  categoria: Categoria | null;
  modo: ModoHora;
  horas: Decimal;
}

/**
 * Horas de cada segmento. Con `horasPagadas` (ej. un turno de 9 h de rango que paga 8 h por el
 * almuerzo) las horas se reparten en proporción a los minutos, como `partirNoche` de Turnos: cada
 * parte nocturna se redondea a 2 decimales y la última parte diurna se lleva el resto, así la suma
 * da exacto.
 */
export function horasDeSegmentos(
  segmentos: readonly Segmento[],
  horasPagadas?: Decimal,
): HorasSegmento[] {
  if (horasPagadas === undefined) {
    return segmentos.map((s) => ({
      fecha: s.fecha,
      categoria: s.categoria,
      modo: s.modo,
      horas: horasDeMinutos(s.minutos),
    }));
  }
  const total = segmentos.reduce((s, x) => s + x.minutos, 0);
  if (total === 0) return [];
  const nocturna = (c: Categoria | null) =>
    c === 'nocturna' ||
    c === 'extraNocturna' ||
    c === 'dominicalNocturna' ||
    c === 'dominicalExtraNocturna';
  // Las nocturnas primero; la última (diurna si hay) recibe el resto
  const orden = segmentos
    .map((s, i) => ({ s, i }))
    .sort((x, y) => Number(nocturna(y.s.categoria)) - Number(nocturna(x.s.categoria)) || x.i - y.i);
  const horas = new Array<Decimal>(segmentos.length);
  let asignadas = Decimal.CERO;
  orden.forEach(({ s, i }, k) => {
    if (k === orden.length - 1) {
      horas[i] = horasPagadas.restar(asignadas).redondear(2);
      return;
    }
    const h = horasPagadas
      .multiplicar(Decimal.desdeTexto(String(s.minutos)))
      .dividir(Decimal.desdeTexto(String(total)))
      .redondear(2);
    horas[i] = h;
    asignadas = asignadas.sumar(h);
  });
  return segmentos.map((s, i) => ({
    fecha: s.fecha,
    categoria: s.categoria,
    modo: s.modo,
    horas: horas[i],
  }));
}

/**
 * Junta los segmentos de la misma fecha, categoría y modo antes de pasar a horas, y después reparte
 * como `horasDeSegmentos`. Así cada categoría se redondea una sola vez, como los round() del PHP
 * sobre el total de minutos nocturnos (`partirNoche`, `getHorasManualesClasificadas`): sin esto un
 * turno de 04:00 a 23:00 redondeaba por separado las dos partes nocturnas.
 */
export function horasPorCategoria(
  segmentos: readonly Segmento[],
  horasPagadas?: Decimal,
): HorasSegmento[] {
  const juntos: Segmento[] = [];
  for (const s of segmentos) {
    const igual = juntos.find(
      (j) => j.fecha === s.fecha && j.categoria === s.categoria && j.modo === s.modo,
    );
    if (igual) igual.minutos += s.minutos;
    else juntos.push({ ...s });
  }
  return horasDeSegmentos(juntos, horasPagadas);
}
