import { datetime, double, int, smallint, text, timestamp, varchar } from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/*
 * Fabricación (módulos BOM, MRP y Workstation de Dolibarr), para el área Product Manager
 * (docs/product-manager.md). Fase 0: se declaran ya las columnas que usarán las fases 2 a 4
 * (columnas reales verificadas con information_schema en la copia mercavil031126). Si una fase no
 * llega a usar una columna, se quita aquí al publicarla (regla de CLAUDE.md: solo lo que se usa).
 * Cantidades DOUBLE de Dolibarr: se leen con CAST a DECIMAL en las consultas, nunca como number.
 */

/**
 * llx_bom_bom: lista de materiales. bomtype: 0 fabricación, 1 desmontaje.
 * status: 0 borrador, 1 validada, 9 cancelada. qty: cantidad que produce la lista.
 */
export const listasMateriales = tablaLegado('bom_bom', {
  rowid: int('rowid').primaryKey().autoincrement(),
  entity: int('entity').notNull(),
  ref: varchar('ref', { length: 128 }).notNull(),
  bomtype: int('bomtype'),
  label: varchar('label', { length: 255 }),
  fkProduct: int('fk_product'),
  description: text('description'),
  fkWarehouse: int('fk_warehouse'),
  qty: double('qty', { precision: 24, scale: 8 }),
  efficiency: double('efficiency', { precision: 24, scale: 8 }),
  /** Duración en segundos (Bom::calculateCosts la usa con los puestos de trabajo). */
  duration: double('duration', { precision: 24, scale: 8 }),
  status: int('status').notNull(),
  dateCreation: datetime('date_creation', { mode: 'string' }).notNull(),
  dateValid: datetime('date_valid', { mode: 'string' }),
  fkUserCreat: int('fk_user_creat').notNull(),
  fkUserModif: int('fk_user_modif'),
  fkUserValid: int('fk_user_valid'),
});

/**
 * llx_bom_bomline: componente de una lista de materiales (o servicio de mano de obra).
 * qty_frozen 1: la cantidad no escala con la cantidad a producir. fk_bom_child: sublista.
 */
export const lineasListaMateriales = tablaLegado('bom_bomline', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkBom: int('fk_bom').notNull(),
  fkProduct: int('fk_product').notNull(),
  fkBomChild: int('fk_bom_child'),
  qty: double('qty', { precision: 24, scale: 8 }).notNull(),
  qtyFrozen: smallint('qty_frozen'),
  disableStockChange: smallint('disable_stock_change'),
  efficiency: double('efficiency', { precision: 24, scale: 8 }).notNull(),
  fkUnit: int('fk_unit'),
  position: int('position').notNull(),
  fkDefaultWorkstation: int('fk_default_workstation'),
});

/**
 * llx_mrp_mo: orden de fabricación. status: 0 borrador, 1 validada, 2 en curso, 3 producida,
 * 9 cancelada. mrptype: 0 fabricación, 1 desmontaje.
 */
export const ordenesFabricacion = tablaLegado('mrp_mo', {
  rowid: int('rowid').primaryKey().autoincrement(),
  entity: int('entity').notNull(),
  ref: varchar('ref', { length: 128 }).notNull(),
  mrptype: int('mrptype'),
  label: varchar('label', { length: 255 }),
  qty: double('qty').notNull(),
  fkWarehouse: int('fk_warehouse'),
  status: int('status').notNull(),
  fkProduct: int('fk_product').notNull(),
  fkBom: int('fk_bom'),
  dateStartPlanned: datetime('date_start_planned', { mode: 'string' }),
  dateEndPlanned: datetime('date_end_planned', { mode: 'string' }),
  dateCreation: datetime('date_creation', { mode: 'string' }).notNull(),
  dateValid: datetime('date_valid', { mode: 'string' }),
  fkUserCreat: int('fk_user_creat').notNull(),
  fkUserModif: int('fk_user_modif'),
  fkUserValid: int('fk_user_valid'),
});

/**
 * llx_mrp_production: líneas de la orden. role: 'toconsume' / 'toproduce' (lo planeado) y
 * 'consumed' / 'produced' (lo hecho, con fk_mrp_production a la línea planeada y
 * fk_stock_movement al movimiento de inventario que generó).
 */
export const lineasOrdenFabricacion = tablaLegado('mrp_production', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkMo: int('fk_mo').notNull(),
  position: int('position').notNull(),
  fkProduct: int('fk_product').notNull(),
  fkWarehouse: int('fk_warehouse'),
  qty: double('qty').notNull(),
  qtyFrozen: smallint('qty_frozen'),
  disableStockChange: smallint('disable_stock_change'),
  batch: varchar('batch', { length: 128 }),
  role: varchar('role', { length: 10 }),
  fkMrpProduction: int('fk_mrp_production'),
  fkStockMovement: int('fk_stock_movement'),
  dateCreation: datetime('date_creation', { mode: 'string' }).notNull(),
  fkUserCreat: int('fk_user_creat').notNull(),
  fkDefaultWorkstation: int('fk_default_workstation'),
  fkUnit: int('fk_unit'),
});

/**
 * llx_workstation_workstation: puesto de trabajo (fase 3). type: 'HUMAN', 'MACHINE' o 'BOTH'.
 * status: 1 activo, 0 inactivo. thm_*: tarifa por hora estimada (DOUBLE). Sin índice único en ref:
 * erp-node revisa que no se repita (bajo candado). tms se actualiza solo (ON UPDATE).
 */
export const puestosTrabajo = tablaLegado('workstation_workstation', {
  rowid: int('rowid').primaryKey().autoincrement(),
  entity: int('entity'),
  ref: varchar('ref', { length: 128 }).notNull(),
  label: varchar('label', { length: 255 }),
  type: varchar('type', { length: 7 }),
  status: smallint('status').notNull(),
  nbOperatorsRequired: int('nb_operators_required'),
  thmOperatorEstimated: double('thm_operator_estimated'),
  thmMachineEstimated: double('thm_machine_estimated'),
  dateCreation: datetime('date_creation', { mode: 'string' }).notNull(),
  tms: timestamp('tms', { mode: 'string' }),
  fkUserCreat: int('fk_user_creat').notNull(),
  fkUserModif: int('fk_user_modif'),
});

/** llx_workstation_workstation_usergroup: grupos de usuarios (operarios) de un puesto. */
export const gruposPuestoTrabajo = tablaLegado('workstation_workstation_usergroup', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkWorkstation: int('fk_workstation'),
  fkUsergroup: int('fk_usergroup'),
});

/** llx_workstation_workstation_resource: recursos (máquinas, llx_resource) de un puesto. */
export const recursosPuestoTrabajo = tablaLegado('workstation_workstation_resource', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkWorkstation: int('fk_workstation'),
  fkResource: int('fk_resource'),
});
