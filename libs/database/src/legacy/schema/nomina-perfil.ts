import { datetime, int, json, smallint, text, timestamp, varchar } from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/**
 * Tablas de nómina (nomina-perfil): perfil de nómina del usuario y sus cuentas bancarias
 * (custom/nomina: admin/perfil_nomina.php y admin/user_bank.php). Solo las columnas que se usan.
 * Las consultas del dominio van en SQL (libs/domain/src/nomina/perfil/*.repositorio.ts).
 */

/** llx_user_rib: cuentas bancarias del usuario (empleado). */
export const nominaCuentasUsuario = tablaLegado('user_rib', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkUser: int('fk_user').notNull(),
  entity: int('entity').notNull(),
  label: varchar('label', { length: 30 }),
  bank: varchar('bank', { length: 255 }),
  number: varchar('number', { length: 255 }),
  bic: varchar('bic', { length: 11 }),
  ibanPrefix: varchar('iban_prefix', { length: 100 }),
  proprio: varchar('proprio', { length: 60 }),
  defaultRib: smallint('default_rib').notNull(),
});

/** llx_user_rib_extrafields: banco ACH y tipo de cuenta (S ahorros, D corriente). */
export const nominaCuentasUsuarioExtrafields = tablaLegado('user_rib_extrafields', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkObject: int('fk_object').notNull(),
  codigoBancoPago: varchar('codigo_banco_pago', { length: 255 }),
  tipoCuenta: varchar('tipo_cuenta', { length: 255 }),
  fkBancoPago: int('fk_banco_pago'),
});

/** llx_c_bancos_ach: bancos con su código ACH. */
export const nominaBancosAch = tablaLegado('c_bancos_ach', {
  rowid: int('rowid').primaryKey().autoincrement(),
  codigo: varchar('codigo', { length: 10 }).notNull(),
  nombre: varchar('nombre', { length: 120 }).notNull(),
  activo: smallint('activo').notNull(),
});

/** llx_libranzas: descuentos por libranza del empleado (status 0 = anulada). */
export const nominaLibranzas = tablaLegado('libranzas', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkUserCreat: int('fk_user_creat').notNull(),
  valor: int('valor'),
  cuotas: int('cuotas'),
  cuotasPagadas: int('cuotas_pagadas'),
  descripcion: text('descripcion'),
  fkUser: int('fk_user').notNull(),
  status: int('status'),
  fkTercero: int('fk_tercero'),
});

/** llx_libranzas_pagos: cuotas de libranza descontadas en una nómina. */
export const nominaLibranzasPagos = tablaLegado('libranzas_pagos', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkNomina: int('fk_nomina').notNull(),
  fkLibranza: int('fk_libranza').notNull(),
});

/** llx_nomina_operaciones: historial de cambios de salario y seguridad social del empleado. */
export const nominaOperaciones = tablaLegado('nomina_operaciones', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkUserCreat: int('fk_user_creat').notNull(),
  fkUser: int('fk_user').notNull(),
  anterior: varchar('anterior', { length: 300 }).notNull(),
  nuevo: varchar('nuevo', { length: 300 }).notNull(),
  /** 2 ARL/AFP, 3 caja, 4 EPS, 6 salario (como los escribe api_perfil.class.php). */
  tipo: int('tipo').notNull(),
});

/** llx_user_historial: log de acciones del módulo de nómina (logs_list.php). */
export const nominaHistorialUsuario = tablaLegado('user_historial', {
  rowid: int('rowid').primaryKey().autoincrement(),
  tms: timestamp('tms', { mode: 'string' }),
  fkUserCreat: int('fk_user_creat').notNull(),
  descripcion: varchar('descripcion', { length: 200 }),
  fkUser: int('fk_user'),
  fecha: datetime('fecha', { mode: 'string' }),
  datosAdicionales: json('datos_adicionales'),
});
