import { PREFIJO_LEGADO, type CampoGrilla } from '@erp/database';
import { sql } from 'drizzle-orm';

/**
 * Piezas de SQL que comparten los repositorios de provisiones: tablas opcionales, columnas de la
 * grilla y de la fila APR (solo los `*.repositorio.ts` las usan).
 */

export const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

export type Fila = Record<string, unknown>;

/** Columnas de la grilla del listado de provisiones (listProvisiones). */
export const CAMPOS_PROVISIONES = {
  lpe_ref: { sql: 'lpe.ref', tipo: 'texto' },
  lpe_fecha: { sql: 'lpe.fecha', tipo: 'fecha' },
  lpe_rowid: { sql: 'lpe.rowid', tipo: 'numero' },
  lpe_pension: { sql: 'lpe.pension', tipo: 'numero' },
  lpe_riesgos_laborales: { sql: 'lpe.riesgos_laborales', tipo: 'numero' },
  lpe_total_neto: { sql: 'lpe.total_neto', tipo: 'numero' },
  lpe_provision_vacaciones: { sql: 'lpe.provision_vacaciones', tipo: 'numero' },
  lpe_sena: { sql: 'lpe.sena', tipo: 'numero' },
  lpe_icbf: { sql: 'lpe.icbf', tipo: 'numero' },
  lpe_salud: { sql: 'lpe.salud', tipo: 'numero' },
  lpe_caja_compensacion: { sql: 'lpe.caja_compensacion', tipo: 'numero' },
  lpe_prima_servicios: { sql: 'lpe.prima_servicios', tipo: 'numero' },
  lpe_cesantias: { sql: 'lpe.cesantias', tipo: 'numero' },
  lpe_interes_cesantias: { sql: 'lpe.interes_cesantias', tipo: 'numero' },
  lpe_total: { sql: 'lpe.total', tipo: 'numero' },
  lpe_tms: { sql: 'lpe.tms', tipo: 'fecha' },
  lpe_fk_user_creat: { sql: 'lpe.fk_user_creat', tipo: 'numero' },
  lpe_fk_user_modif: { sql: 'lpe.fk_user_modif', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;

export type CampoProvisiones = keyof typeof CAMPOS_PROVISIONES;

/** Conceptos que se guardan en la fila APR (mismo orden que el PHP). */
export const COLUMNAS_APR = [
  'cesantias',
  'interes_cesantias',
  'prima_servicios',
  'provision_vacaciones',
  'pension',
  'caja_compensacion',
  'riesgos_laborales',
  'salud',
  'sena',
  'icbf',
  'total',
  'total_neto',
] as const;

/** Tablas opcionales (módulo sin reinicializar o sin contabilidad de integros). */
export const TABLAS_PROVISIONES = {
  hist: 'provisiones_empleador_hist',
  contrato: 'nomina_liquidacion_contrato',
  pagosVacaciones: 'nomina_vacaciones_pagos',
  pagosEntidades: 'nomina_provisiones_pagos',
  libro: 'integros_accounting_bookkeeping',
  notas: 'integros_notas_contables',
  egresos: 'integros_comprobantes_egresos',
} as const;

/** Primer día del mes y del mes siguiente (AAAA-MM-DD). */
export function rangoMes(anio: number, mes: number): { desde: string; hasta: string } {
  const sig = mes === 12 ? [anio + 1, 1] : [anio, mes + 1];
  const f = (a: number, m: number) =>
    `${String(a).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
  return { desde: f(anio, mes), hasta: f(sig[0], sig[1]) };
}
