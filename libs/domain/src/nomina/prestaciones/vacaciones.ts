import { type Decimal } from '@erp/shared';
import { diasComputables, type DiasNoComputables, type NovedadNoComputable } from './dias.js';
import {
  aPesos,
  CERO,
  dec,
  noNegativo,
  pisoPositivo,
  proporcion,
  TRESCIENTOS_SESENTA,
  TREINTA,
} from './redondeo.js';

/**
 * Vacaciones (CST arts. 186 a 192; art. 189 compensación en dinero; Ley 1429 de 2010 art. 20).
 * docs/nomina-reglas-prestaciones.md §7.
 *
 *   días causados = días 360 trabajados × 15 / 360
 *   valor         = base × días hábiles / 30
 *   al retiro     = base × días 360 pendientes / 720   (= base / 30 × días causados pendientes)
 *
 * Son 15 días HÁBILES por año. Se pagan con el salario ordinario al salir (sin auxilio de
 * transporte ni horas extra); con salario variable, el promedio del último año (art. 192). Los
 * domingos y festivos dentro del disfrute son descanso remunerado aparte (salario / 30 por día).
 */

export const DIAS_VACACIONES_POR_ANIO = 15;

/**
 * Días de vacaciones causados por días 360 trabajados: `días × 15 / 360`, con decimales.
 *
 * Corrige Dolibarr: el listado de vacaciones (api_vacaciones, js/vacaciones) usaba días
 * CALENDARIO reales desde el ingreso divididos por 360 (un año de 365 días causaba 15,2 días);
 * la liquidación del contrato usaba días 360. Ahora todo es en días 360.
 */
export function diasCausados(dias360Trabajados: number): Decimal {
  if (dias360Trabajados <= 0) return CERO;
  return proporcion(dec(dias360Trabajados), DIAS_VACACIONES_POR_ANIO, TRESCIENTOS_SESENTA);
}

/** Valor de unos días hábiles de vacaciones: `round(base × días / 30)`. */
export function valorVacaciones(base: Decimal, diasHabiles: Decimal | number): Decimal {
  const dias = dec(diasHabiles);
  if (!dias.mayorQue(CERO)) return CERO;
  return aPesos(proporcion(base, dias, TREINTA));
}

/** Saldo de vacaciones de un empleado. */
export interface SaldoVacaciones {
  inicio: string;
  corte: string;
  dias360: number;
  noComputables: DiasNoComputables;
  /** Días 360 que cuentan. */
  diasTrabajados: number;
  /** Días hábiles causados (con decimales). */
  causados: Decimal;
  /** Días ya tomados o compensados (incluye los "días anteriores" cargados a mano). */
  tomados: Decimal;
  /** Causados − tomados, sin bajar de 0 (con decimales). */
  pendientes: Decimal;
  /** Pendientes enteros (lo que muestra la pantalla para programar el disfrute: `floor`). */
  pendientesEnteros: number;
}

/**
 * Saldo de vacaciones: días 360 desde la fecha base (ingreso o el último corte) hasta el corte,
 * menos suspensiones, inasistencias y licencias no remuneradas (CST art. 51 y 53: esos días no
 * cuentan para vacaciones), × 15 / 360, menos lo ya tomado.
 *
 * Corrige Dolibarr: ni el listado ni la liquidación del contrato descontaban las suspensiones
 * y licencias no remuneradas del tiempo para vacaciones (decisión del equipo en el documento).
 */
export function saldoVacaciones(entrada: {
  fechaBase: string;
  corte: string;
  tomados: Decimal | number;
  novedades?: readonly NovedadNoComputable[];
}): SaldoVacaciones {
  const d = diasComputables({
    ingreso: entrada.fechaBase,
    desde: entrada.fechaBase,
    corte: entrada.corte,
    novedades: entrada.novedades,
  });
  const causados = diasCausados(d.dias);
  const tomados = dec(entrada.tomados);
  const pendientes = noNegativo(causados.restar(tomados));
  return {
    inicio: d.inicio,
    corte: entrada.corte,
    dias360: d.dias360,
    noComputables: d.noComputables,
    diasTrabajados: d.dias,
    causados,
    tomados,
    pendientes,
    pendientesEnteros: pisoPositivo(pendientes),
  };
}

/**
 * Compensación en dinero de las vacaciones pendientes al terminar el contrato (art. 189):
 * `round(base × días pendientes / 30)`, menos lo ya pagado por vacaciones en nóminas del mismo
 * período (lo hacía la liquidación del contrato con `valor_vacaciones_periodo`).
 *
 * Corrige Dolibarr: la liquidación del contrato sumaba al total `vacaciones_faltantes` =
 * días / (base − auxilio) × 30 (días divididos por pesos) en vez del valor en pesos.
 */
export function compensacionVacacionesRetiro(entrada: {
  base: Decimal;
  pendientes: Decimal;
  pagadasEnNomina?: Decimal;
}): Decimal {
  return noNegativo(
    valorVacaciones(entrada.base, entrada.pendientes).restar(entrada.pagadasEnNomina ?? CERO),
  );
}

/** Valor de los domingos y festivos dentro del disfrute (descanso remunerado): `round(salario / 30 × días)`. */
export function valorDescansoEnVacaciones(salario: Decimal, dias: number): Decimal {
  if (dias <= 0) return CERO;
  return aPesos(proporcion(salario, dias, TREINTA));
}

/**
 * Fecha en que termina el disfrute de unos días hábiles de vacaciones, saltando los días que no
 * son hábiles para el empleado (domingos, festivos y su día de descanso, que da el llamador).
 * Devuelve el último día de vacaciones y los días de descanso que quedaron dentro.
 */
export function finDisfrute(entrada: {
  inicio: string;
  diasHabiles: number;
  esHabil: (fecha: string) => boolean;
}): { ultimoDia: string; regreso: string; diasCalendario: number; diasDescanso: number } {
  if (entrada.diasHabiles <= 0) {
    return {
      ultimoDia: entrada.inicio,
      regreso: entrada.inicio,
      diasCalendario: 0,
      diasDescanso: 0,
    };
  }
  const [a, m, d] = entrada.inicio.split('-').map(Number);
  let habiles = 0;
  let k = 0;
  let descanso = 0;
  let fecha = entrada.inicio;
  // Tope de seguridad: 10 veces los días pedidos (nunca hay tantos festivos seguidos).
  while (habiles < entrada.diasHabiles && k < entrada.diasHabiles * 10 + 30) {
    fecha = new Date(Date.UTC(a, m - 1, d + k)).toISOString().slice(0, 10);
    if (entrada.esHabil(fecha)) habiles++;
    else descanso++;
    k++;
  }
  // El regreso es el siguiente día hábil.
  const diaN = (n: number) => new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
  let j = k;
  let regreso = diaN(j);
  while (!entrada.esHabil(regreso) && j < k + 60) regreso = diaN(++j);
  return { ultimoDia: fecha, regreso, diasCalendario: k, diasDescanso: descanso };
}
