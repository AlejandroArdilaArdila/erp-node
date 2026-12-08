import { Decimal } from '@erp/shared';
import {
  type ContextoClasificacion,
  clasificarIntervalo,
  diaNumero,
  fechaDeDia,
  horasDeSegmentos,
  intervaloAbs,
  type RangoTrabajado,
  type Segmento,
} from './clasificacion.js';
import type { PartidaValorable } from './valoracion.js';
import {
  type Categoria,
  CATEGORIAS_EXTRA,
  DEFINICIONES,
  type HorasPorCategoria,
  horasVacias,
  type ModoHora,
} from './tipos.js';

/**
 * Orquestación única de las horas extra y recargos de un empleado en un período
 * (docs/nomina-reglas-horas-extra.md §6). En Dolibarr cada fuente se clasificaba por su lado y se
 * juntaban en el navegador (`prefetchRecargosRotativos`) sumando por categoría, con reglas de
 * cruce repartidas en tres sitios. Acá todas las fuentes entran como rangos de tiempo y cada
 * minuto se paga una sola vez, según esta precedencia:
 *
 *   1. `exceso`   exceso semanal confirmado en Turnos (convierte horas del turno en extra)
 *   2. `turno`    turno asignado del rotativo (horas ordinarias: recargo nocturno / dominical)
 *   3. `aprobada` hora extra aprobada de integrostime (salida tardía justificada)
 *   4. `manual`   horas manuales de Turnos (clic derecho en la celda)
 *
 * Los ajustes que nómina digita por categoría (diálogo de horas extra, plantilla de novedades) no
 * traen horario, así que no se pueden cruzar minuto a minuto: o suman (`sumar`) o reemplazan la
 * categoría (`reemplazar`), y siempre dejan advertencia si ya había horas automáticas.
 */

export type OrigenRango = 'exceso' | 'turno' | 'aprobada' | 'manual';
export type Origen = OrigenRango | 'nomina';

export const PRECEDENCIA: readonly OrigenRango[] = ['exceso', 'turno', 'aprobada', 'manual'];

export interface RangoFuente extends RangoTrabajado {
  origen: OrigenRango;
  /** Cómo se trabajó: turno = ordinaria; aprobada / exceso = suplementaria; manual según el día. */
  modo: ModoHora;
  /** Los primeros minutos con otro modo: descanso trabajado = jornada diaria como `descanso`. */
  iniciales?: { modo: ModoHora; minutos: number };
  /** El día es un descanso obligatorio del empleado (ver OpcionesTramo.diaDescanso). */
  diaDescanso?: boolean;
  /** Horas que paga el rango si no son todas las del horario (turno con almuerzo). */
  horasPagadas?: Decimal;
  /** Dominical dentro de la jornada habitual (solo recargo). Por defecto: true en `turno`. */
  dentroDeJornada?: boolean;
  /** Id de la fila de origen, para la auditoría. */
  referencia?: string | number;
}

export interface AjusteNomina {
  categoria: Categoria;
  horas: Decimal;
  modo: 'sumar' | 'reemplazar';
  fecha?: string;
  dentroDeJornada?: boolean;
  motivo?: string;
}

export interface Partida {
  origen: Origen;
  fecha: string | null;
  categoria: Categoria;
  horas: Decimal;
  dentroDeJornada: boolean;
  referencia?: string | number;
}

export interface Descartado {
  origen: OrigenRango;
  referencia?: string | number;
  fecha: string;
  minutos: number;
  cubiertoPor: OrigenRango;
}

export interface ExcesoTope {
  tipo: 'dia' | 'semana';
  /** Fecha del día, o lunes de la semana. */
  clave: string;
  horas: Decimal;
  tope: number;
}

export interface ResultadoConsolidado {
  horas: HorasPorCategoria;
  partidas: Partida[];
  /** Minutos que no se pagan porque ya los paga una fuente de más precedencia. */
  descartados: Descartado[];
  excesosTope: ExcesoTope[];
  advertencias: string[];
}

export interface ContextoConsolidacion extends ContextoClasificacion {
  topeExtraDiario: number;
  topeExtraSemanal: number;
}

type Intervalo = { a: number; b: number; origen: OrigenRango };

/** Quita de [a, b) lo ya tomado; devuelve lo que queda y lo que se descartó. */
function restarTomados(
  a: number,
  b: number,
  tomados: readonly Intervalo[],
): { quedan: Array<[number, number]>; cubiertos: Intervalo[] } {
  let quedan: Array<[number, number]> = [[a, b]];
  const cubiertos: Intervalo[] = [];
  for (const t of tomados) {
    const siguiente: Array<[number, number]> = [];
    for (const [x, y] of quedan) {
      if (t.b <= x || t.a >= y) {
        siguiente.push([x, y]);
        continue;
      }
      cubiertos.push({ a: Math.max(x, t.a), b: Math.min(y, t.b), origen: t.origen });
      if (t.a > x) siguiente.push([x, t.a]);
      if (t.b < y) siguiente.push([t.b, y]);
    }
    quedan = siguiente;
  }
  return { quedan: quedan.sort((p, q) => p[0] - q[0]), cubiertos };
}

const lunesDe = (fecha: string): string => {
  const n = diaNumero(fecha);
  const dow = new Date(n * 86_400_000).getUTCDay();
  return fechaDeDia(n - ((dow + 6) % 7));
};

/** Junta todas las fuentes de un empleado sin pagar dos veces el mismo minuto. */
export function consolidar(
  rangos: readonly RangoFuente[],
  ajustes: readonly AjusteNomina[],
  ctx: ContextoConsolidacion,
): ResultadoConsolidado {
  const partidas: Partida[] = [];
  const descartados: Descartado[] = [];
  const advertencias: string[] = [];
  const tomados: Intervalo[] = [];

  const ordenados = [...rangos].sort((x, y) => {
    const p = PRECEDENCIA.indexOf(x.origen) - PRECEDENCIA.indexOf(y.origen);
    return p !== 0 ? p : intervaloAbs(x)[0] - intervaloAbs(y)[0];
  });

  for (const r of ordenados) {
    const [a, b] = intervaloAbs(r);
    const { quedan, cubiertos } = restarTomados(a, b, tomados);
    for (const c of cubiertos) {
      descartados.push({
        origen: r.origen,
        ...(r.referencia !== undefined ? { referencia: r.referencia } : {}),
        fecha: fechaDeDia(Math.floor(c.a / 1440)),
        minutos: c.b - c.a,
        cubiertoPor: c.origen,
      });
    }
    const segmentos: Segmento[] = [];
    let usado = 0;
    for (const [x, y] of quedan) {
      const iniciales = r.iniciales
        ? { modo: r.iniciales.modo, minutos: Math.max(0, r.iniciales.minutos - usado) }
        : undefined;
      segmentos.push(
        ...clasificarIntervalo(x, y, r.fecha, r.modo, ctx, {
          ...(iniciales ? { iniciales } : {}),
          ...(r.diaDescanso ? { diaDescanso: true } : {}),
        }),
      );
      usado += y - x;
      tomados.push({ a: x, b: y, origen: r.origen });
    }
    // Horas pagadas en proporción a lo que queda del rango (un turno al que el exceso semanal le
    // quitó su última hora paga menos horas ordinarias)
    const pagadas =
      r.horasPagadas === undefined
        ? undefined
        : r.horasPagadas
            .multiplicar(Decimal.desdeTexto(String(usado)))
            .dividir(Decimal.desdeTexto(String(b - a)))
            .redondear(2);
    for (const h of horasDeSegmentos(segmentos, pagadas)) {
      if (h.categoria === null || !h.horas.mayorQue(Decimal.CERO)) continue;
      partidas.push({
        origen: r.origen,
        fecha: h.fecha,
        categoria: h.categoria,
        horas: h.horas,
        // Un descanso trabajado nunca está "dentro de la jornada": paga hora + recargo
        dentroDeJornada: h.modo !== 'descanso' && (r.dentroDeJornada ?? r.origen === 'turno'),
        ...(r.referencia !== undefined ? { referencia: r.referencia } : {}),
      });
    }
  }

  // Ajustes de nómina por categoría
  for (const aj of ajustes) {
    if (!aj.horas.mayorQue(Decimal.CERO) && aj.modo === 'sumar') continue;
    const automaticas = partidas.filter(
      (p) => p.categoria === aj.categoria && p.origen !== 'nomina',
    );
    const horasAuto = automaticas.reduce((s, p) => s.sumar(p.horas), Decimal.CERO);
    const etiqueta = DEFINICIONES[aj.categoria].etiqueta;
    if (aj.modo === 'reemplazar') {
      for (const p of automaticas) partidas.splice(partidas.indexOf(p), 1);
      if (horasAuto.toString() !== aj.horas.toString()) {
        advertencias.push(
          `${etiqueta}: nómina reemplazó ${horasAuto.toString()} h automáticas por ${aj.horas.toString()} h${aj.motivo ? ` (${aj.motivo})` : ''}.`,
        );
      }
    } else if (horasAuto.mayorQue(Decimal.CERO)) {
      advertencias.push(
        `${etiqueta}: nómina sumó ${aj.horas.toString()} h a ${horasAuto.toString()} h que ya venían de Turnos u horas aprobadas; revise que no sean las mismas.`,
      );
    }
    if (aj.horas.mayorQue(Decimal.CERO)) {
      partidas.push({
        origen: 'nomina',
        fecha: aj.fecha ?? null,
        categoria: aj.categoria,
        horas: aj.horas,
        dentroDeJornada: aj.dentroDeJornada ?? false,
      });
    }
  }

  const horas = horasVacias();
  for (const p of partidas) horas[p.categoria] = horas[p.categoria].sumar(p.horas);

  // Topes de trabajo suplementario: aviso, no bloqueo (como _avisarTopeHorasExtra)
  const excesosTope: ExcesoTope[] = [];
  const porDia = new Map<string, Decimal>();
  const porSemana = new Map<string, Decimal>();
  for (const p of partidas) {
    if (!p.fecha || !CATEGORIAS_EXTRA.includes(p.categoria)) continue;
    porDia.set(p.fecha, (porDia.get(p.fecha) ?? Decimal.CERO).sumar(p.horas));
    const l = lunesDe(p.fecha);
    porSemana.set(l, (porSemana.get(l) ?? Decimal.CERO).sumar(p.horas));
  }
  const pasa = (h: Decimal, tope: number) => h.mayorQue(Decimal.desdeTexto(String(tope)));
  for (const [clave, h] of [...porDia].sort()) {
    if (!pasa(h, ctx.topeExtraDiario)) continue;
    excesosTope.push({ tipo: 'dia', clave, horas: h, tope: ctx.topeExtraDiario });
    advertencias.push(
      `El ${clave} suma ${h.toString()} h extra (tope legal: ${ctx.topeExtraDiario} h por día).`,
    );
  }
  for (const [clave, h] of [...porSemana].sort()) {
    if (!pasa(h, ctx.topeExtraSemanal)) continue;
    excesosTope.push({ tipo: 'semana', clave, horas: h, tope: ctx.topeExtraSemanal });
    advertencias.push(
      `La semana del ${clave} suma ${h.toString()} h extra (tope legal: ${ctx.topeExtraSemanal} h por semana).`,
    );
  }

  return { horas, partidas, descartados, excesosTope, advertencias };
}

/**
 * Partidas listas para `valorarPartidas`: cada una con el porcentaje vigente en su fecha (las de
 * nómina sin fecha toman `fechaPorDefecto`, normalmente el fin del período).
 */
export function partidasValorables(
  partidas: readonly Partida[],
  porcentajesEn: (fecha: string) => Record<Categoria, Decimal>,
  fechaPorDefecto: string,
): PartidaValorable[] {
  return partidas.map((p) => ({
    categoria: p.categoria,
    horas: p.horas,
    porcentaje: porcentajesEn(p.fecha ?? fechaPorDefecto)[p.categoria],
    dentroDeJornada: p.dentroDeJornada,
  }));
}
