import { type Decimal } from '@erp/shared';
import { diasComputables, type DiasNoComputables, type NovedadNoComputable } from './dias.js';
import { aPesos, CERO, dec, proporcion, TRESCIENTOS_SESENTA } from './redondeo.js';

/**
 * Cesantías (CST art. 249; Ley 50 de 1990 art. 99) e intereses sobre cesantías (Ley 52 de 1975;
 * Decreto 116 de 1976). docs/nomina-reglas-prestaciones.md §5 y §6.
 *
 *   cesantías = base × días / 360
 *   intereses = cesantías × días × 12 % / 360
 *
 * Liquidación anual con corte al 31 de diciembre (las cesantías se consignan al fondo antes del
 * 14 de febrero; los intereses se pagan al empleado antes del 31 de enero), o al retiro (se pagan
 * directamente al empleado). El período empieza el 1 de enero, o en el ingreso, o al día
 * siguiente de la última liquidación.
 */

/** Tasa anual de los intereses de cesantías (Ley 52 de 1975): 12 %. */
export const TASA_INTERESES_CESANTIAS = dec('0.12');

/** Cesantías de un número de días: `round(base × días / 360)`. */
export function valorCesantias(base: Decimal, dias: number): Decimal {
  if (dias <= 0) return CERO;
  return aPesos(proporcion(base, dias, TRESCIENTOS_SESENTA));
}

/**
 * Intereses de cesantías: `round(cesantías × días × 12 % / 360)`, sobre las cesantías YA
 * redondeadas (como el PHP de cesantías y de la liquidación del contrato).
 *
 * Corrige Dolibarr: la liquidación del contrato calculaba dos valores distintos de intereses
 * (`interes_cesantias` con la constante INTERES y redondeado, y `cesantias_resumen_interes` con
 * 0.12 fijo y sin redondear, que era el que se sumaba al total); ahora hay uno solo.
 */
export function valorInteresesCesantias(
  cesantias: Decimal,
  dias: number,
  tasaAnual: Decimal = TASA_INTERESES_CESANTIAS,
): Decimal {
  if (dias <= 0 || !cesantias.mayorQue(CERO)) return CERO;
  return aPesos(
    cesantias.multiplicar(dec(dias)).multiplicar(tasaAnual).dividir(TRESCIENTOS_SESENTA),
  );
}

/** Resultado de la liquidación de cesantías e intereses de un período. */
export interface Cesantias {
  inicio: string;
  corte: string;
  dias360: number;
  noComputables: DiasNoComputables;
  dias: number;
  base: Decimal;
  cesantias: Decimal;
  intereses: Decimal;
}

/**
 * Cesantías e intereses de un período (anual o al retiro): días 360 desde el mayor entre el
 * ingreso y `desde` (1 de enero o día siguiente a la última liquidación) hasta el corte (31 de
 * diciembre o retiro), menos las novedades no computables (CST art. 53).
 * Salario integral: el llamador pasa base 0 (art. 132), y da 0.
 */
export function cesantiasPeriodo(entrada: {
  ingreso: string;
  desde: string;
  corte: string;
  base: Decimal;
  novedades?: readonly NovedadNoComputable[];
  tasaIntereses?: Decimal;
}): Cesantias {
  const d = diasComputables({
    ingreso: entrada.ingreso,
    desde: entrada.desde,
    corte: entrada.corte,
    novedades: entrada.novedades,
  });
  const cesantias = valorCesantias(entrada.base, d.dias);
  return {
    inicio: d.inicio,
    corte: entrada.corte,
    dias360: d.dias360,
    noComputables: d.noComputables,
    dias: d.dias,
    base: entrada.base,
    cesantias,
    intereses: valorInteresesCesantias(cesantias, d.dias, entrada.tasaIntereses),
  };
}

/**
 * Período de cesantías de un año: del 1 de enero (o el ingreso) al 31 de diciembre, o hasta el
 * retiro si es antes. Corrige Dolibarr: el listado anual escogía el año por la fecha de HOY
 * (enero a marzo = año anterior) y cortaba en la fecha de hoy si era el año en curso.
 */
export function rangoAnualCesantias(
  anio: number,
  retiro?: string,
): { desde: string; corte: string } {
  const fin = `${anio}-12-31`;
  return { desde: `${anio}-01-01`, corte: retiro && retiro < fin ? retiro : fin };
}
