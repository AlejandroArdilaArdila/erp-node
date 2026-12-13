import { Decimal } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import { masDias, diaSemana } from '../comun/fechas.js';
import type { NovedadesPorDia } from '../comun/novedades-dia.js';
import { diaNumero, clasificarIntervalo } from '../recargos/clasificacion.js';
import type { Categoria } from '../recargos/tipos.js';
import { minutosDeHoras, horasDe, rango, hhmm } from './horas.js';
import {
  type DiaTurno,
  LIMITE_HORAS_SEMANAL,
  cero,
  maxCero,
  TOLERANCIA,
  type HorasPorTipo,
  type NormasTurnos,
  contexto,
  porCategoria,
  type TipoHora,
  minimo,
  clave,
} from './recargos.js';

/**
 * Exceso semanal sobre el límite de horas (NominaTurnos): cálculo por semana, reparto desde el
 * último turno y su detalle guardado en JSON.
 */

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
