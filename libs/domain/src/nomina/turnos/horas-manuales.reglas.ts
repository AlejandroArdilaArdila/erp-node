import { Decimal } from '@erp/shared';
import type { Festivos } from '../comun/calendario.js';
import { masDias, diaSemana, ddmm } from '../comun/fechas.js';
import { diaNumero, clasificarIntervalo } from '../recargos/clasificacion.js';
import type { ModoHora, Categoria } from '../recargos/tipos.js';
import type { TramoExcesoConfirmado } from './exceso-semanal.reglas.js';
import { type Tramo, rango, horasDe, sumaMin, restar, minutosDeHoras } from './horas.js';
import {
  type HorasPorTipo,
  type TipoHora,
  cero,
  type NormasTurnos,
  contexto,
  clave,
  porCategoria,
  sumar,
} from './recargos.js';

/** Horas manuales de turnos: clasificación por tipo de hora (getHorasManualesClasificadas). */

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
