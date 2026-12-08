import { Decimal } from '@erp/shared';

/**
 * Política única de redondeo de las prestaciones sociales (docs/nomina-reglas-prestaciones.md §1).
 *
 * - Los cálculos se hacen con `Decimal` exacto y multiplicando ANTES de dividir
 *   (`base × días / 360`, no `base / 360 × días`), para no arrastrar el redondeo de un cociente.
 * - Solo el valor final de cada concepto se redondea al peso, con la mitad alejándose de cero
 *   (`round()` de PHP). Las bases (salario promedio) no se redondean antes de usarse.
 * - Los días de vacaciones causados se truncan a días enteros solo donde el PHP lo hacía para
 *   mostrar "días disponibles" (`floor`); el valor en pesos usa los días con decimales.
 */

export const CERO = Decimal.CERO;
export const UNO = Decimal.desdeTexto('1');
export const TREINTA = Decimal.desdeTexto('30');
export const TRESCIENTOS_SESENTA = Decimal.desdeTexto('360');
export const SETECIENTOS_VEINTE = Decimal.desdeTexto('720');
export const CIEN = Decimal.desdeTexto('100');

/** Decimal desde un número o texto (los días y las tasas suelen venir como número). */
export function dec(v: Decimal | number | string): Decimal {
  if (v instanceof Decimal) return v;
  return Decimal.desdeTexto(String(v));
}

/** Al peso, la mitad alejándose de cero (`round($v)` de PHP). */
export function aPesos(v: Decimal): Decimal {
  return v.redondear(0);
}

/** `valor × numerador / denominador` multiplicando primero (sin redondeo intermedio de 8 decimales en el cociente). */
export function proporcion(
  valor: Decimal,
  numerador: Decimal | number,
  denominador: Decimal | number,
): Decimal {
  return valor.multiplicar(dec(numerador)).dividir(dec(denominador));
}

/** Parte entera hacia abajo de un valor positivo (`floor`); los negativos dan 0. */
export function pisoPositivo(v: Decimal): number {
  if (!v.mayorQue(CERO)) return 0;
  return Number(v.toString().split('.')[0]);
}

/** El mayor de dos decimales. */
export function maximo(a: Decimal, b: Decimal): Decimal {
  return a.mayorQue(b) ? a : b;
}

/** El menor de dos decimales. */
export function minimo(a: Decimal, b: Decimal): Decimal {
  return a.mayorQue(b) ? b : a;
}

/** `max(0, v)`. */
export function noNegativo(v: Decimal): Decimal {
  return maximo(CERO, v);
}

/** true si `a` es mayor o igual que `b`. */
export function mayorOIgual(a: Decimal, b: Decimal): boolean {
  return !b.mayorQue(a);
}
