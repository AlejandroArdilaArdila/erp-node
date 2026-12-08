import type { Decimal } from '@erp/shared';
import { fechasEntre } from '../comun/fechas.js';
import {
  aPesos,
  CERO,
  dec,
  descuentosEmpleado,
  diasCalendario,
  finDisfrute,
  normalizarTasa,
  TASAS_LEGALES,
  valorDescansoEnVacaciones,
} from '../prestaciones/index.js';

/**
 * Reglas de la pantalla de vacaciones (api_vacaciones.class.php y nomina_vacaciones_pagos.class.php)
 * que no son fórmulas de prestaciones: las fórmulas (días causados, saldo, valor, fin del disfrute,
 * descuentos) vienen de `prestaciones/`; aquí solo se arman sus entradas y salidas.
 */

/** Programación de un disfrute: último día, regreso y días que corrió una licencia. */
export interface DisfruteProgramado {
  /** Último día de vacaciones (lo que se guarda en vuelve_vacaciones). */
  ultimoDia: string;
  /** Siguiente día laborable del empleado. */
  regreso: string;
  /** Días laborables cubiertos por una licencia: no cuentan y corren el fin (calcularFinVacacion). */
  diasCorridosLicencia: number;
  /** Domingos, festivos y descansos del empleado dentro del disfrute. */
  diasDescanso: number;
}

/**
 * Fin de unas vacaciones de `dias` hábiles desde `inicio` (calcularFinVacacion): los días que no
 * son laborables para el empleado (`laborable`, con su jornada o su turno si es rotativo) y los
 * días con licencia (la licencia suspende las vacaciones) no consumen días. Usa `finDisfrute`.
 */
export function programarDisfrute(entrada: {
  inicio: string;
  dias: number;
  laborable: (f: string) => boolean;
  licencias: ReadonlySet<string>;
}): DisfruteProgramado {
  const { laborable, licencias } = entrada;
  const r = finDisfrute({
    inicio: entrada.inicio,
    diasHabiles: entrada.dias,
    esHabil: (f) => laborable(f) && !licencias.has(f),
  });
  let corridos = 0;
  for (const f of fechasEntre(entrada.inicio, r.ultimoDia)) {
    if (laborable(f) && licencias.has(f)) corridos++;
  }
  return {
    ultimoDia: r.ultimoDia,
    regreso: r.regreso,
    diasCorridosLicencia: corridos,
    diasDescanso: Math.max(0, r.diasCalendario - entrada.dias - corridos),
  };
}

/**
 * Domingos y festivos dentro de una vacación guardada: días calendario menos días hábiles
 * (NominaVacacionesPagos::diasDescansoVacacion, columna "Festivos / Domingos").
 */
export function diasDescansoVacacion(desde: string, hasta: string, diasHabiles: number): number {
  return Math.max(0, diasCalendario(desde, hasta) - Math.trunc(diasHabiles));
}

/** Estado de pago de una vacación (sqlEstadoPago). */
export type EstadoPago = 'anticipo' | 'nomina' | 'pendiente';

/** Texto visible del estado de pago (camposHistorico). */
export const TEXTO_ESTADO_PAGO: Record<EstadoPago, string> = {
  anticipo: 'Pagada por anticipo',
  nomina: 'Pagada en nómina',
  pendiente: 'Pendiente',
};

/** Pago de una vacación por una nómina (NominaVacacionesPagos::pagosNomina). */
export interface PagoNomina {
  ref: string | null;
  /** status de liquidaciones_totales: 2 = validada. */
  status: number;
  dias: string;
}

/** Referencias de las nóminas en borrador (no validadas) que incluyen la vacación. */
export function nominasEnBorrador(pagos: readonly PagoNomina[]): string[] {
  return [...new Set(pagos.filter((p) => p.status !== 2 && p.ref).map((p) => p.ref as string))];
}

/** Aviso de las nóminas en borrador que hay que volver a guardar. */
export function avisoBorrador(refs: readonly string[], accion: string): string {
  return refs.length > 0 ? ` La nómina en borrador ${refs.join(', ')} ${accion}` : '';
}

/** Lo que se necesita del empleado para liquidar un anticipo de vacaciones. */
export interface EmpleadoAnticipo {
  salario: Decimal;
  tipoContrato: number | null;
  /** Descripción del tipo de contrato en minúsculas (para "tiempo parcial"). */
  tipoContratoTexto: string;
  pensionado: boolean;
  pensionadoDescuentaSalud: boolean;
}

/** Liquidación del pago anticipado de una vacación (sin las cuentas contables). */
export interface LiquidacionAnticipo {
  valor: Decimal;
  diasDescanso: number;
  valorDescanso: Decimal;
  total: Decimal;
  salud: Decimal;
  pension: Decimal;
  fondoSolidaridad: Decimal;
  retencion: Decimal;
  neto: Decimal;
  aportePensionEmpresa: Decimal;
  aporteCaja: Decimal;
}

/**
 * Valores del anticipo de vacaciones (NominaVacacionesPagos::liquidarAnticipo): los días hábiles a
 * valor de vacaciones, los domingos y festivos dentro de ella a salario ordinario
 * (`valorDescansoEnVacaciones`), los descuentos al empleado (`descuentosEmpleado`, con las tasas
 * SALUD y PENSION configuradas) y los aportes del empleador (pensión 12 %, caja 4 %). Devuelve un
 * error si la retención supera lo que queda después de los descuentos.
 */
export function liquidarAnticipo(entrada: {
  valor: Decimal;
  diasDescanso: number;
  retencion: Decimal;
  empleado: EmpleadoAnticipo;
  smmlv: Decimal;
  tasas: { salud?: string; pension?: string };
}): LiquidacionAnticipo | { error: string } {
  const e = entrada.empleado;
  const valor = aPesos(entrada.valor);
  const retencion = aPesos(entrada.retencion.mayorQue(CERO) ? entrada.retencion : CERO);
  const diasDescanso = Math.max(0, Math.trunc(entrada.diasDescanso));
  const valorDescanso = valorDescansoEnVacaciones(e.salario, diasDescanso);
  const total = valor.sumar(valorDescanso);
  const d = descuentosEmpleado({
    base: total,
    salarioMensual: e.salario,
    smmlv: entrada.smmlv,
    tipoContrato: e.tipoContrato,
    pensionado: e.pensionado,
    pensionadoDescuentaSalud: e.pensionadoDescuentaSalud,
    tasaSalud: normalizarTasa(entrada.tasas.salud, TASAS_LEGALES.SALUD_EMPLEADO),
    tasaPension: normalizarTasa(entrada.tasas.pension, TASAS_LEGALES.PENSION_EMPLEADO),
  });
  // Contrato de tiempo parcial: no se le descuenta salud (como el PHP). Candidato a pasar a
  // `descuentosEmpleado` (prestaciones/aportes.ts).
  const salud = e.tipoContratoTexto.includes('parcial') ? CERO : d.salud;
  const descuentos = salud.sumar(d.pension).sumar(d.fondoSolidaridad);
  if (retencion.mayorQue(total.restar(descuentos))) {
    return { error: 'La retención en la fuente no puede ser mayor que el valor a pagar.' };
  }
  return {
    valor,
    diasDescanso,
    valorDescanso,
    total,
    salud,
    pension: d.pension,
    fondoSolidaridad: d.fondoSolidaridad,
    retencion,
    neto: total.restar(descuentos).restar(retencion),
    aportePensionEmpresa: e.pensionado
      ? CERO
      : aPesos(total.multiplicar(TASAS_LEGALES.PENSION_EMPRESA)),
    aporteCaja: aPesos(total.multiplicar(TASAS_LEGALES.CAJA)),
  };
}

/** Pesos como "$1.234.567" (number_format(…, 0, ',', '.') de las tarjetas). */
export function pesosTexto(v: Decimal): string {
  const [entero] = aPesos(v).toString().split('.');
  const negativo = entero.startsWith('-');
  const digitos = negativo ? entero.slice(1) : entero;
  return `$${negativo ? '-' : ''}${digitos.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** Decimal de una columna (DECIMAL / INT) o 0. */
export function decimalDe(v: string | null | undefined): Decimal {
  if (v === null || v === undefined || v.trim() === '') return CERO;
  try {
    return dec(v.trim());
  } catch {
    return CERO;
  }
}
