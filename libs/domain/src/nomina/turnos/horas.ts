import { Decimal } from '@erp/shared';
import { horasDeMinutos, minutosDe } from '../recargos/clasificacion.js';

/**
 * Aritmética de tramos de Turnos (libsIntegros/php/horas_turnos.lib.php). La clasificación de las
 * horas (noche, dominical, extra) no vive acá: es la de `nomina/recargos`
 * (docs/nomina-reglas-horas-extra.md).
 *
 * Rangos en minutos desde la medianoche del día de la celda, [inicio, fin); un rango que cruza la
 * medianoche termina después de 1440.
 */
export type Tramo = readonly [number, number];

const SESENTA = Decimal.desdeTexto('60');

/** [inicio, fin) de un rango; si fin <= inicio cruza la medianoche (horasTurnosRango). */
export function rango(desde: string, hasta: string): Tramo {
  const a = minutosDe(desde);
  const b = minutosDe(hasta);
  return [a, b <= a ? b + 1440 : b];
}

/** Quita [a, b) de los tramos (horasTurnosRestar). */
export function restar(tramos: readonly Tramo[], a: number, b: number): Tramo[] {
  const out: Tramo[] = [];
  for (const [x, y] of tramos) {
    if (b <= x || a >= y) {
      out.push([x, y]);
      continue;
    }
    if (a > x) out.push([x, a]);
    if (b < y) out.push([b, y]);
  }
  return out;
}

/** Minutos que suman los tramos (horasTurnosSumaMin). */
export const sumaMin = (tramos: readonly Tramo[]): number =>
  tramos.reduce((s, [x, y]) => s + y - x, 0);

/**
 * HH:MM de un minuto del día, módulo 1440 (horasTurnosHHMM). Corrige Dolibarr: con un minuto
 * negativo el % de PHP daba una hora negativa ("-1:-30"); acá da la hora del día anterior.
 */
export function hhmm(min: number): string {
  const m = ((Math.trunc(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Horas de unos minutos con 2 decimales (round($min / 60, 2)). */
export const horasDe = horasDeMinutos;

/** Minutos enteros de unas horas (round($horas * 60)). */
export const minutosDeHoras = (h: Decimal): number =>
  Number(h.multiplicar(SESENTA).redondear(0).toString());
