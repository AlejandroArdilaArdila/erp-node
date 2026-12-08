import { Decimal } from '@erp/shared';
import { esContratoCivil, CONTRATO } from './base-salarial.js';
import { aPesos, CERO, dec, mayorOIgual } from './redondeo.js';

/**
 * Aportes a seguridad social y parafiscales (Ley 100 de 1993; Ley 797 de 2003 art. 8 fondo de
 * solidaridad; Ley 21 de 1982 caja, SENA e ICBF; E.T. art. 114-1 exoneración).
 * docs/nomina-reglas-prestaciones.md §8.
 */

/** Tasas legales de los aportes. */
export const TASAS_LEGALES = {
  SALUD_EMPLEADO: dec('0.04'),
  PENSION_EMPLEADO: dec('0.04'),
  SALUD_EMPRESA: dec('0.085'),
  PENSION_EMPRESA: dec('0.12'),
  CAJA: dec('0.04'),
  SENA: dec('0.02'),
  ICBF: dec('0.03'),
} as const;

/**
 * Normaliza una tasa configurada (`tasaAporteEmpresa` de NominaContable): '8.5' o 8.5 se toman
 * como porcentaje (÷ 100); 0, vacía o absurda (más de 5 veces la legal, p. ej. 0.85) → la legal.
 */
export function normalizarTasa(
  configurada: string | number | null | undefined,
  legal: Decimal,
): Decimal {
  const texto = String(configurada ?? '')
    .trim()
    .replace(',', '.');
  let v: Decimal;
  try {
    v = texto === '' ? CERO : Decimal.desdeTexto(texto);
  } catch {
    v = CERO;
  }
  if (v.mayorQue(dec(1))) v = v.dividir(dec(100));
  if (!v.mayorQue(CERO) || (legal.mayorQue(CERO) && v.mayorQue(legal.multiplicar(dec(5))))) {
    return legal;
  }
  return v;
}

/**
 * Porcentaje del fondo de solidaridad pensional según el salario en SMMLV (Ley 797/2003 art. 8):
 * desde 4 SMMLV 1 %; 16-17: 1,2 %; 17-18: 1,4 %; 18-19: 1,6 %; 19-20: 1,8 %; 20 o más: 2 %.
 * Sin aporte de pensión (pensionado, contrato civil o aprendiz) no hay solidaridad.
 */
export function tasaFondoSolidaridad(salario: Decimal, smmlv: Decimal): Decimal {
  if (!smmlv.mayorQue(CERO)) return CERO;
  const veces = (n: number) => smmlv.multiplicar(dec(n));
  if (mayorOIgual(salario, veces(20))) return dec('0.02');
  if (mayorOIgual(salario, veces(19))) return dec('0.018');
  if (mayorOIgual(salario, veces(18))) return dec('0.016');
  if (mayorOIgual(salario, veces(17))) return dec('0.014');
  if (mayorOIgual(salario, veces(16))) return dec('0.012');
  if (mayorOIgual(salario, veces(4))) return dec('0.01');
  return CERO;
}

/** Descuentos al empleado sobre un pago que es salario. */
export interface DescuentosEmpleado {
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
}

/**
 * Salud, pensión y fondo de solidaridad a cargo del empleado sobre `base` (como el anticipo de
 * vacaciones, nomina_vacaciones_pagos): contrato civil (106/109) sin descuentos; pensionado sin
 * pensión ni solidaridad (y sin salud salvo que descuente salud); aprendiz (107) sin pensión.
 *
 * Corrige Dolibarr: el anticipo de vacaciones llamaba "aprendiz" a los contratos 106 y 109
 * (prestación de servicios y honorarios) y al verdadero aprendiz (107) le descontaba salud. El
 * aprendiz SENA no aporta: la empresa paga su salud completa (Ley 789/2002 art. 30).
 */
export function descuentosEmpleado(entrada: {
  base: Decimal;
  salarioMensual: Decimal;
  smmlv: Decimal;
  tipoContrato?: number | null;
  pensionado?: boolean;
  pensionadoDescuentaSalud?: boolean;
  tasaSalud?: Decimal;
  tasaPension?: Decimal;
}): DescuentosEmpleado {
  const nada = { salud: CERO, pension: CERO, fondoSolidaridad: CERO };
  if (esContratoCivil(entrada.tipoContrato) || entrada.tipoContrato === CONTRATO.APRENDIZAJE) {
    return nada;
  }
  const salud =
    entrada.pensionado && !entrada.pensionadoDescuentaSalud
      ? CERO
      : aPesos(entrada.base.multiplicar(entrada.tasaSalud ?? TASAS_LEGALES.SALUD_EMPLEADO));
  if (entrada.pensionado) return { ...nada, salud };
  const pension = aPesos(
    entrada.base.multiplicar(entrada.tasaPension ?? TASAS_LEGALES.PENSION_EMPLEADO),
  );
  const fondoSolidaridad = aPesos(
    entrada.base.multiplicar(tasaFondoSolidaridad(entrada.salarioMensual, entrada.smmlv)),
  );
  return { salud, pension, fondoSolidaridad };
}

/**
 * true si el empleado queda exonerado de salud empresa, SENA e ICBF (E.T. art. 114-1): la
 * empresa es exonerada (constante `exempt_from_payment` distinta de "0") y el empleado gana
 * MENOS de 10 SMMLV.
 */
export function exoneradoParafiscales(entrada: {
  empresaExonerada: boolean;
  salarioMensual: Decimal;
  smmlv: Decimal;
}): boolean {
  return (
    entrada.empresaExonerada && entrada.smmlv.multiplicar(dec(10)).mayorQue(entrada.salarioMensual)
  );
}
