import { Decimal } from '@erp/shared';
import { CATEGORIAS, type Categoria } from '../recargos/tipos.js';
import { valorSinRedondear } from '../recargos/valoracion.js';
import { igualJs, js, type ValorJs } from './js.js';

/**
 * Valor de las horas extra y recargos de la fila del liquidador (calcValorHE, calcValorHEFila,
 * dominicalSoloRecargo y _revalorizarDominicales de custom/nomina/js/nomina2.js), con la fórmula
 * única de `recargos/valoracion.ts`: horas × salario × factor / horas del mes, al peso.
 *
 * Corrige Dolibarr: con el detalle por días, los dominicales se redondeaban por día y se sumaban; aquí
 * la categoría se redondea una vez (docs/nomina-reglas-horas-extra.md §5).
 */

/** Jornada del empleado para decidir si un dominical está dentro de ella (dominicalSoloRecargo). */
export interface JornadaFila {
  /** NominaJornada::getDominicalesEnJornada: por fecha, o el valor por defecto. */
  dominicalJornada?: { defecto?: unknown; dias?: Record<string, unknown> } | null;
  es_rotativo?: ValorJs;
  semana_habil?: ValorJs;
  dia_descanso?: ValorJs;
}

/** dominicalSoloRecargo: ¿el domingo o festivo es parte de la jornada (se paga solo el recargo)? */
export function dominicalDentroDeJornada(fila: JornadaFila, fecha?: string): boolean {
  const dj = fila.dominicalJornada;
  if (dj) {
    if (fecha && dj.dias && fecha in dj.dias) return Boolean(dj.dias[fecha]);
    return Boolean(dj.defecto);
  }
  if (igualJs(fila.es_rotativo, 1)) return true;
  const sh = Number(
    fila.semana_habil instanceof Decimal ? fila.semana_habil.toString() : fila.semana_habil,
  );
  if (sh === 4 || sh === 5) return true;
  if (sh === 3) {
    const d = fila.dia_descanso;
    return d === null || d === undefined || d === '' || Number(d) !== 0;
  }
  return false;
}

export interface EntradaHorasExtra extends JornadaFila {
  salary?: ValorJs;
  /** Horas por categoría (diurna, nocturna, …). */
  horas: Partial<Record<Categoria, ValorJs>>;
  /** Horas dominicales por fecha (heDetalle), para decidir la jornada de cada día. */
  detalle?: Array<{ tipo: string; fecha?: string; horas: ValorJs }>;
}

/** Porcentajes de la empresa (HEREGULAR, HENOCTURNA…, por categoría) y HORAS_MES. */
export interface ParametrosHorasExtra {
  porcentajes: Record<Categoria, ValorJs>;
  horasMes: number;
}

const DOMINICALES_JORNADA: readonly Categoria[] = ['dominical', 'dominicalNocturna'];

/** Valor por categoría (`<categoria>Total` de la fila) y el total. */
export function valorarHorasExtra(
  e: EntradaHorasExtra,
  p: ParametrosHorasExtra,
): { porCategoria: Record<Categoria, Decimal>; total: Decimal } {
  const salario = js(e.salary);
  const horasMes = p.horasMes || 240;
  const porCategoria = {} as Record<Categoria, Decimal>;
  let total = Decimal.CERO;
  for (const c of CATEGORIAS) {
    const horas = js(e.horas[c]);
    let valor = Decimal.CERO;
    if (horas.mayorQue(Decimal.CERO)) {
      const porcentaje = js(p.porcentajes[c]);
      const partida = (h: Decimal, dentro: boolean) =>
        valorSinRedondear(
          { categoria: c, horas: h, porcentaje, dentroDeJornada: dentro },
          salario,
          horasMes,
        );
      const dias = DOMINICALES_JORNADA.includes(c)
        ? (e.detalle ?? []).filter((x) => x.tipo === c)
        : [];
      const enDetalle = dias.reduce((a, x) => a.sumar(js(x.horas)), Decimal.CERO);
      // Con el detalle completo, cada día con su jornada; si no, la jornada de la fila.
      const completo =
        dias.length > 0 &&
        enDetalle.restar(horas).absoluto().mayorQue(Decimal.desdeTexto('0.001')) === false;
      valor = (
        completo
          ? dias.reduce(
              (a, x) => a.sumar(partida(js(x.horas), dominicalDentroDeJornada(e, x.fecha))),
              Decimal.CERO,
            )
          : partida(horas, DOMINICALES_JORNADA.includes(c) && dominicalDentroDeJornada(e))
      ).redondear(0);
    }
    porCategoria[c] = valor;
    total = total.sumar(valor);
  }
  return { porCategoria, total };
}
