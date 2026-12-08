import { Decimal } from '@erp/shared';
import { aPesos } from '../prestaciones/redondeo.js';
import { CATEGORIAS, type Categoria, DEFINICIONES } from './tipos.js';

/**
 * Valor en pesos de las horas extra y recargos (docs/nomina-reglas-horas-extra.md §5). Una sola
 * fórmula para la nómina, la plantilla de novedades y la liquidación de contrato, que en Dolibarr
 * eran `calcValorHE` (nomina2.js), `_valorHorasExtrasLiquidacion` (api_nomina), la fórmula de la
 * plantilla Excel y `extraHourFunctions2` (js/liquidacion/horasExtras.js):
 *
 *   valor = horas × salario × factor / horas del mes
 *   factor = % / 100 + (1 si se paga la hora completa)
 *
 * Se multiplica antes de dividir y se redondea al peso una sola vez por categoría (política de
 * prestaciones/redondeo.ts).
 */

const CIEN = Decimal.desdeTexto('100');
const UNO = Decimal.desdeTexto('1');

/** Valor de la hora ordinaria: salario / horas del mes (sin redondear; para mostrar, 2 decimales). */
export function valorHora(salario: Decimal, horasMes: number): Decimal {
  return salario.dividir(Decimal.desdeTexto(String(horasMes)));
}

/**
 * true si la categoría paga la hora completa además del recargo. Recargo nocturno: no. Horas extra:
 * sí. Dominical/festivo: no si el día es parte de la jornada habitual (`dentroDeJornada`), sí si era
 * su día de descanso.
 */
export function incluyeHora(categoria: Categoria, dentroDeJornada: boolean): boolean {
  const n = DEFINICIONES[categoria].naturaleza;
  if (n === 'recargo') return false;
  if (n === 'extra') return true;
  return !dentroDeJornada;
}

export function factor(
  categoria: Categoria,
  porcentaje: Decimal,
  dentroDeJornada: boolean,
): Decimal {
  const f = porcentaje.dividir(CIEN);
  return incluyeHora(categoria, dentroDeJornada) ? f.sumar(UNO) : f;
}

/** Unas horas de una categoría con su porcentaje y si el día era parte de la jornada. */
export interface PartidaValorable {
  categoria: Categoria;
  horas: Decimal;
  porcentaje: Decimal;
  dentroDeJornada: boolean;
}

/** Valor sin redondear de una partida: horas × salario × factor / horas del mes. */
export function valorSinRedondear(
  p: PartidaValorable,
  salario: Decimal,
  horasMes: number,
): Decimal {
  return p.horas
    .multiplicar(salario)
    .multiplicar(factor(p.categoria, p.porcentaje, p.dentroDeJornada))
    .dividir(Decimal.desdeTexto(String(horasMes)));
}

/** Valor al peso de unas horas de una sola categoría (calcValorHE). */
export function valorar(p: PartidaValorable, salario: Decimal, horasMes: number): Decimal {
  return aPesos(valorSinRedondear(p, salario, horasMes));
}

export interface ValorCategoria {
  horas: Decimal;
  valor: Decimal;
}

export interface Valoracion {
  valorHora: Decimal;
  horasMes: number;
  categorias: Record<Categoria, ValorCategoria>;
  total: Decimal;
}

/**
 * Valora todas las partidas de un empleado en un período. Las partidas de una misma categoría con
 * distinto porcentaje (cambio de ley a mitad del período) o distinta jornada se suman sin redondear
 * y la categoría se redondea una vez al peso.
 */
export function valorarPartidas(
  partidas: readonly PartidaValorable[],
  salario: Decimal,
  horasMes: number,
): Valoracion {
  const acumulado = Object.fromEntries(
    CATEGORIAS.map((c) => [c, { horas: Decimal.CERO, valor: Decimal.CERO }]),
  ) as Record<Categoria, ValorCategoria>;
  for (const p of partidas) {
    const a = acumulado[p.categoria];
    a.horas = a.horas.sumar(p.horas);
    a.valor = a.valor.sumar(valorSinRedondear(p, salario, horasMes));
  }
  let total = Decimal.CERO;
  for (const c of CATEGORIAS) {
    acumulado[c].valor = aPesos(acumulado[c].valor);
    total = total.sumar(acumulado[c].valor);
  }
  return { valorHora: valorHora(salario, horasMes), horasMes, categorias: acumulado, total };
}
