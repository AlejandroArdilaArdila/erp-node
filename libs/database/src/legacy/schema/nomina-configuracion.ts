import {
  date,
  decimal,
  float,
  int,
  smallint,
  timestamp,
  tinyint,
  varchar,
} from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/** Tablas de nómina (nomina-configuracion). Solo las columnas que se usan. */

/** llx_c_nomina_roles: roles de nómina (administrativo, operativo…) para la contabilización. */
export const nominaRoles = tablaLegado('c_nomina_roles', {
  rowid: int('rowid').primaryKey().autoincrement(),
  codigo: varchar('codigo', { length: 50 }).notNull(),
  descripcion: varchar('descripcion', { length: 100 }).notNull(),
  active: tinyint('active'),
});

/** llx_c_nomina_conceptos: conceptos de nómina (devengos y deducciones) que se contabilizan. */
export const nominaConceptos = tablaLegado('c_nomina_conceptos', {
  rowid: int('rowid').primaryKey().autoincrement(),
  codigoConcepto: varchar('codigo_concepto', { length: 50 }).notNull(),
  labelInterfaz: varchar('label_interfaz', { length: 100 }).notNull(),
  tipoNaturaleza: varchar('tipo_naturaleza', { length: 10 }),
  active: tinyint('active'),
});

/** llx_c_nomina_config_contable: cuentas de cada concepto por rol (único por rol, concepto y entidad). */
export const nominaConfigContable = tablaLegado('c_nomina_config_contable', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkRol: int('fk_rol').notNull(),
  fkConcepto: int('fk_concepto').notNull(),
  cuentaDebito: varchar('cuenta_debito', { length: 32 }),
  cuentaCredito: varchar('cuenta_credito', { length: 32 }),
  cuentaDebito100: varchar('cuenta_debito_100', { length: 32 }),
  cuentaCredito100: varchar('cuenta_credito_100', { length: 32 }),
  active: tinyint('active'),
  entity: int('entity'),
});

/** llx_c_nomina_config_contable_ss: cuentas de cada entidad de seguridad social por rol. */
export const nominaConfigContableSs = tablaLegado('c_nomina_config_contable_ss', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkRol: int('fk_rol').notNull(),
  fkEntidadSs: int('fk_entidad_ss').notNull(),
  cuentaDebito: varchar('cuenta_debito', { length: 32 }),
  cuentaCredito: varchar('cuenta_credito', { length: 32 }),
  active: tinyint('active'),
  entity: int('entity'),
});

/**
 * llx_c_nomina_configuracion_seguridad_social: EPS, ARL, AFP, cajas, fondos de cesantías y riesgos
 * ARL. En las entidades `valor` (FLOAT) guarda el id del tercero; en RIESGO_ARL, el porcentaje.
 */
export const nominaSeguridadSocial = tablaLegado('c_nomina_configuracion_seguridad_social', {
  rowid: int('rowid').primaryKey().autoincrement(),
  code: varchar('code', { length: 128 }).notNull(),
  descripcion: varchar('descripcion', { length: 128 }).notNull(),
  valor: float('valor'),
  active: smallint('active'),
});

/** llx_c_nomina_configuracion: valores de cada año fiscal (enteros, en pesos). */
export const nominaValoresAnuales = tablaLegado('c_nomina_configuracion', {
  rowid: int('rowid').primaryKey().autoincrement(),
  anioFiscal: int('anio_fiscal').notNull(),
  salarioMinimo: int('salario_minimo').notNull(),
  uvt: int('uvt'),
  uvtRetencion: int('uvt_retencion'),
  auxilioTransporte: int('auxilio_transporte').notNull(),
  active: smallint('active'),
});

/** llx_c_bonos_recurrentes: catálogo de bonos recurrentes. */
export const nominaBonosRecurrentes = tablaLegado('c_bonos_recurrentes', {
  rowid: int('rowid').primaryKey().autoincrement(),
  label: varchar('label', { length: 300 }).notNull(),
  active: smallint('active'),
});

/** llx_user_bonus: bonos recurrentes asignados a cada empleado. */
export const nominaBonosUsuario = tablaLegado('user_bonus', {
  rowid: int('rowid').primaryKey().autoincrement(),
  tms: timestamp('tms', { mode: 'string' }).notNull(),
  value: decimal('value', { precision: 22, scale: 2 }).notNull(),
  fkObject: int('fk_object').notNull(),
  fkUser: int('fk_user').notNull(),
  fechaInicio: date('fecha_inicio', { mode: 'string' }),
  fechaFin: date('fecha_fin', { mode: 'string' }),
});

/** llx_c_deducciones_recurrentes: catálogo de deducciones recurrentes (`value` es texto). */
export const nominaDeduccionesRecurrentes = tablaLegado('c_deducciones_recurrentes', {
  rowid: int('rowid').primaryKey().autoincrement(),
  label: varchar('label', { length: 300 }).notNull(),
  value: varchar('value', { length: 300 }).notNull(),
  active: smallint('active'),
  global: tinyint('global').notNull(),
  fkUser: int('fk_user'),
});

/** llx_user_deductions: deducciones recurrentes asignadas a cada empleado. */
export const nominaDeduccionesUsuario = tablaLegado('user_deductions', {
  rowid: int('rowid').primaryKey().autoincrement(),
  tms: timestamp('tms', { mode: 'string' }).notNull(),
  value: decimal('value', { precision: 22, scale: 2 }).notNull(),
  fkObject: int('fk_object').notNull(),
  fkUser: int('fk_user').notNull(),
  fechaInicio: date('fecha_inicio', { mode: 'string' }),
  fechaFin: date('fecha_fin', { mode: 'string' }),
});
