import { PREFIJO_LEGADO, type CampoGrilla } from '@erp/database';
import { sql } from 'drizzle-orm';

/**
 * Piezas de SQL que comparten los repositorios de la liquidación: tablas de detalle y columnas
 * de las grillas (solo los `*.repositorio.ts` las usan).
 */

export const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

export type Fila = Record<string, unknown>;

export type Valor = string | number | null;

/** Columnas de la grilla del listado de liquidaciones (listNominas). */
export const CAMPOS_LIQUIDACIONES = {
  llt_rowid: { sql: 'llt.rowid', tipo: 'numero' },
  llt_ref: { sql: 'llt.ref', tipo: 'texto' },
  llt_status: { sql: 'llt.status', tipo: 'lista', valores: ['0', '1', '2'] },
  llt_fechainicio: { sql: 'llt.fechainicio', tipo: 'fecha' },
  llt_fechafin: { sql: 'llt.fechafin', tipo: 'fecha' },
  llt_fecha_pago: { sql: 'llt.fechaconsignacion', tipo: 'fecha' },
  llt_tms: { sql: 'llt.tms', tipo: 'fecha' },
  llt_salariosdevengados: { sql: 'llt.salariosdevengados', tipo: 'numero' },
  llt_pagosnetos: { sql: 'llt.pagosnetos', tipo: 'numero' },
  llt_centro_costo: { sql: 'cc.titulo', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;

export type CampoLiquidaciones = keyof typeof CAMPOS_LIQUIDACIONES;

/** Columnas de la grilla del detalle de una liquidación (detalleNomina). */
export const CAMPOS_DETALLE = {
  t_rowid: { sql: 't.rowid', tipo: 'numero' },
  t_ref: { sql: 't.ref', tipo: 'texto' },
  fullname: { sql: "CONCAT(u.lastname,' ',u.firstname)", tipo: 'texto' },
  ue_cedula: { sql: 'ue.cedula', tipo: 'texto' },
  t_fecha_liquidacion: { sql: 't.fecha_liquidacion', tipo: 'fecha' },
  t_total_devengado: { sql: 't.total_devengado', tipo: 'numero' },
  t_dias_trabajados: { sql: 't.dias_trabajados', tipo: 'numero' },
  t_fondo_solidaridad: { sql: 't.fondo_solidaridad', tipo: 'numero' },
  t_bono: { sql: 't.bono', tipo: 'numero' },
  t_salud: { sql: 't.salud', tipo: 'numero' },
  t_pension: { sql: 't.pension', tipo: 'numero' },
  t_total_neto: { sql: 't.total_neto', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;

export type CampoDetalle = keyof typeof CAMPOS_DETALLE;

/** Historial de liquidaciones (getLiquidacionHistorial). */
export const CAMPOS_HISTORIAL = {
  fullname: { sql: "CONCAT(u.firstname,' ',u.lastname)", tipo: 'texto' },
  tipo_accion: { sql: 'h.tipo_accion', tipo: 'texto' },
  referencia: { sql: 'h.referencia', tipo: 'texto' },
  descripcion: { sql: 'h.descripcion', tipo: 'texto' },
  tms: { sql: 'h.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoHistorial = keyof typeof CAMPOS_HISTORIAL;

/** Detalle campo a campo del historial (getLiquidacionHistorialCampos). */
export const CAMPOS_HISTORIAL_CAMPOS = {
  fullname: { sql: "CONCAT(ua.firstname,' ',ua.lastname)", tipo: 'texto' },
  empleado: { sql: "CONCAT(ue.firstname,' ',ue.lastname)", tipo: 'texto' },
  cambios: { sql: 'h.cambios', tipo: 'texto' },
  tms: { sql: 'h.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoHistorialCampos = keyof typeof CAMPOS_HISTORIAL_CAMPOS;

/** Log de acciones de usuarios (logingActions). */
export const CAMPOS_LOG = {
  fullname: { sql: "CONCAT(ua.firstname,' ',ua.lastname)", tipo: 'texto' },
  empleado: { sql: "CONCAT(us.firstname,' ',us.lastname)", tipo: 'texto' },
  descripcion: { sql: 'uh.descripcion', tipo: 'texto' },
  tms: { sql: 'uh.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;

export type CampoLog = keyof typeof CAMPOS_LOG;

/** Tablas con el detalle de una fila de empleado, por fk_nomina / fk_liquidacion. */
export const DETALLES_POR_NOMINA = [
  'importsoluciones_facturas_nomina',
  'deducciones_nomina',
  'devengos_nomina',
  'nomina_liquidacion_conceptos',
  'nomina_liquidacion_horas_dia',
  'retenciones_renta_trabajo',
  'retenciones_no_constitutivos',
  'retenciones_rentas_exentas',
  'libranzas_pagos',
];

export const DETALLES_POR_LIQUIDACION = [
  'bonificaciones',
  'deducciones',
  'retenciones',
  'retenciones_semestrales',
];

/** Tablas opcionales de la liquidación (se consulta cuáles existen antes de tocarlas). */
export const TABLAS_LIQUIDACION = [
  ...DETALLES_POR_NOMINA,
  ...DETALLES_POR_LIQUIDACION,
  'horas_extras',
  'nomina_vacaciones_pagos',
  'nomina_base_cotizacion',
];
