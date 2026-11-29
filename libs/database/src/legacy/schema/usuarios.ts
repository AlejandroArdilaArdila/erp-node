import { int, smallint, varchar } from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/** llx_user: usuarios de Dolibarr (solo columnas usadas por erp-node). */
export const usuarios = tablaLegado('user', {
  rowid: int('rowid').primaryKey().autoincrement(),
  entity: int('entity').notNull(),
  login: varchar('login', { length: 50 }).notNull(),
  pass: varchar('pass', { length: 128 }),
  passCrypted: varchar('pass_crypted', { length: 128 }),
  apiKey: varchar('api_key', { length: 128 }),
  statut: smallint('statut').notNull(),
  admin: smallint('admin').notNull(),
  firstname: varchar('firstname', { length: 50 }),
  lastname: varchar('lastname', { length: 50 }),
  email: varchar('email', { length: 255 }),
});

/** llx_user_extrafields: campos extra del usuario. `pin_admin` tiene índice único. */
export const usuariosExtrafields = tablaLegado('user_extrafields', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkObject: int('fk_object').notNull(),
  /** PIN de autorización del POS. */
  pinAdmin: varchar('pin_admin', { length: 14 }),
});
