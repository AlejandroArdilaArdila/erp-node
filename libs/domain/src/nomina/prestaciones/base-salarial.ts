import { type Decimal } from '@erp/shared';
import { CERO, dec, maximo, mayorOIgual, proporcion, TREINTA } from './redondeo.js';

/**
 * Bases salariales de las prestaciones (docs/nomina-reglas-prestaciones.md §3).
 *
 * Tipos de contrato del diccionario `c_nomina_configuracion_seguridad_social` (code CONTRATO):
 * 103 término fijo, 104 indefinido, 105 obra o labor, 106 prestación de servicios, 107
 * aprendizaje, 108 ocasional, 109 honorarios. 106 y 109 NO son contratos laborales: no tienen
 * prestaciones sociales ni auxilio de transporte.
 */

export const CONTRATO = {
  TERMINO_FIJO: 103,
  INDEFINIDO: 104,
  OBRA_LABOR: 105,
  PRESTACION_SERVICIOS: 106,
  APRENDIZAJE: 107,
  OCASIONAL: 108,
  HONORARIOS: 109,
} as const;

/** true si el contrato es civil (prestación de servicios u honorarios): sin prestaciones sociales. */
export function esContratoCivil(tipoContrato: number | null | undefined): boolean {
  return tipoContrato === CONTRATO.PRESTACION_SERVICIOS || tipoContrato === CONTRATO.HONORARIOS;
}

/** Salario integral: mínimo 13 SMMLV (10 de salario + 30 % de factor prestacional, CST art. 132). */
export const SMMLV_SALARIO_INTEGRAL = 13;

/** true si el salario alcanza el mínimo del salario integral. */
export function alcanzaSalarioIntegral(salario: Decimal, smmlv: Decimal): boolean {
  return mayorOIgual(salario, smmlv.multiplicar(dec(SMMLV_SALARIO_INTEGRAL)));
}

/**
 * true si al empleado le corresponde auxilio de transporte (Ley 15 de 1959, art. 2): salario
 * hasta 2 SMMLV (`maxValueAllowedForTransportanceAllowance` de nomina2.js), contrato laboral y
 * que no viva cerca del trabajo (`notlivefar = 1` lo quita, como en `calcAllowance`).
 * El salario integral nunca lo lleva (supera los 2 SMMLV).
 */
export function aplicaAuxilioTransporte(entrada: {
  salario: Decimal;
  smmlv: Decimal;
  tipoContrato?: number | null;
  viveCerca?: boolean;
}): boolean {
  if (esContratoCivil(entrada.tipoContrato)) return false;
  if (entrada.viveCerca) return false;
  return mayorOIgual(entrada.smmlv.multiplicar(dec(2)), entrada.salario);
}

/**
 * Salario mensual promedio: `devengado / días × 30` (las primas, las cesantías y la liquidación
 * del contrato lo calculaban igual en tres sitios). Sin días, `null` (el llamador usa el salario
 * del empleado). No se redondea: es una base, se redondea el valor final (§1).
 */
export function salarioPromedio(devengado: Decimal, dias: number): Decimal | null {
  if (dias <= 0) return null;
  return proporcion(devengado, TREINTA, dias);
}

/** Lo que entra a la base de una prestación, por qué y desde dónde se armó. */
export interface BasePrestacion {
  /** Base mensual con la que se calcula la prestación. */
  base: Decimal;
  /** Salario (fijo o promedio) sin el auxilio. */
  salario: Decimal;
  /** Auxilio de transporte sumado (0 si no aplica). */
  auxilio: Decimal;
  /** 'promedio' si el salario varió y se usó el promedio; 'ultimo' si se usó el salario vigente. */
  origen: 'promedio' | 'ultimo';
}

/**
 * Base de PRIMA y CESANTÍAS (CST arts. 249, 253 y 306; Ley 1 de 1963, art. 7: el auxilio de
 * transporte se suma para prestaciones sociales).
 *
 * - Con salario variable, o si el salario cambió en los últimos 3 meses (art. 253), el promedio
 *   de lo devengado en el período; si no, el último salario mensual más los pagos variables
 *   promedio (horas extra, recargos, comisiones) que se pasen en `variablePromedio`.
 * - Más el auxilio de transporte mensual si le aplica.
 * - Salario integral: no tiene prima ni cesantías (art. 132): base 0.
 *
 * Corrige Dolibarr: las cesantías anuales y las primas usaban SIEMPRE el promedio de lo
 * devengado (y las primas restaban el pago de vacaciones, las cesantías no), mientras que la
 * liquidación del contrato usaba salario + variable digitado + auxilio. Ahora es una sola regla;
 * el llamador decide si hubo variación (decisión del equipo en el documento).
 */
export function basePrimaCesantias(entrada: {
  salarioActual: Decimal;
  /** Promedio mensual de lo devengado SIN auxilio, prima ni vacaciones pagadas (null si no hay nóminas). */
  promedioDevengado: Decimal | null;
  /** true si el salario varió en los últimos 3 meses o es variable. */
  salarioVariable: boolean;
  /** Promedio mensual de pagos variables, cuando se usa el último salario. */
  variablePromedio?: Decimal;
  /** Auxilio de transporte mensual vigente (0 si no aplica). */
  auxilioMensual: Decimal;
  salarioIntegral?: boolean;
}): BasePrestacion {
  if (entrada.salarioIntegral) {
    return { base: CERO, salario: CERO, auxilio: CERO, origen: 'ultimo' };
  }
  const usarPromedio = entrada.salarioVariable && entrada.promedioDevengado !== null;
  const salario = usarPromedio
    ? (entrada.promedioDevengado as Decimal)
    : entrada.salarioActual.sumar(entrada.variablePromedio ?? CERO);
  const auxilio = maximo(CERO, entrada.auxilioMensual);
  return {
    base: salario.sumar(auxilio),
    salario,
    auxilio,
    origen: usarPromedio ? 'promedio' : 'ultimo',
  };
}

/**
 * Base de VACACIONES (CST art. 192): el salario ordinario al momento de salir a vacaciones, SIN
 * auxilio de transporte ni horas extra; con salario variable, el promedio de lo devengado en el
 * último año. El salario integral sí tiene vacaciones, sobre el salario integral completo.
 */
export function baseVacaciones(entrada: {
  salarioActual: Decimal;
  promedioDevengado: Decimal | null;
  salarioVariable: boolean;
}): BasePrestacion {
  const usarPromedio = entrada.salarioVariable && entrada.promedioDevengado !== null;
  const salario = usarPromedio ? (entrada.promedioDevengado as Decimal) : entrada.salarioActual;
  return { base: salario, salario, auxilio: CERO, origen: usarPromedio ? 'promedio' : 'ultimo' };
}

/** Factor salarial del salario integral para aportes a seguridad social (Ley 100/93 art. 18): 70 %. */
export const FACTOR_SALARIO_INTEGRAL = dec('0.7');

/** IBC de un salario integral: el 70 %, con el tope general de 25 SMMLV (Ley 797/2003 art. 5). */
export function ibcSalarioIntegral(salario: Decimal, smmlv: Decimal): Decimal {
  const ibc = salario.multiplicar(FACTOR_SALARIO_INTEGRAL);
  const tope = smmlv.multiplicar(dec(25));
  return ibc.mayorQue(tope) ? tope : ibc;
}
