import {
  bigint,
  date,
  datetime,
  decimal,
  double,
  int,
  smallint,
  text,
  timestamp,
  tinyint,
  varchar,
} from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/**
 * llx_facture: facturas y notas crédito. type 0 = estándar, 2 = nota crédito.
 * fk_statut: 0 borrador, 1 validada, 2 pagada, 3 abandonada.
 * `total_ttc` es DOUBLE(24,8): se lee con CAST a DECIMAL para sumar exacto.
 */
export const facturas = tablaLegado('facture', {
  rowid: int('rowid').primaryKey().autoincrement(),
  ref: varchar('ref', { length: 30 }).notNull(),
  type: smallint('type').notNull(),
  fkSoc: int('fk_soc').notNull(),
  /** 1 = pagada. */
  paye: smallint('paye').notNull(),
  /** 'replaced' = cerrada por reemplazo. */
  closeCode: varchar('close_code', { length: 16 }),
  dateLimReglement: date('date_lim_reglement', { mode: 'string' }),
  fkCondReglement: int('fk_cond_reglement').notNull(),
  fkStatut: smallint('fk_statut').notNull(),
  totalTtc: double('total_ttc', { precision: 24, scale: 8 }),
  datef: date('datef', { mode: 'string' }),
  dateValid: date('date_valid', { mode: 'string' }),
  /** Terminal POS (llx_pos_cash.rowid) que generó la factura, como texto. */
  posSource: varchar('pos_source', { length: 32 }),
  datec: datetime('datec', { mode: 'string' }),
  tms: timestamp('tms', { mode: 'string' }),
  notePrivate: text('note_private'),
  fkUserAuthor: int('fk_user_author'),
  fkUserModif: int('fk_user_modif'),
  /** Usuario que validó la factura (el vendedor en el POS). */
  fkUserValid: int('fk_user_valid'),
});

/** llx_facturedet: líneas de factura. `fecha_creacion` es propia de Integros. */
export const facturasDetalle = tablaLegado('facturedet', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkFacture: int('fk_facture').notNull(),
  fkProduct: int('fk_product'),
  qty: double('qty'),
  subprice: double('subprice', { precision: 24, scale: 8 }),
  totalTva: double('total_tva', { precision: 24, scale: 8 }),
  totalTtc: double('total_ttc', { precision: 24, scale: 8 }),
  remisePercent: double('remise_percent'),
  tvaTx: double('tva_tx', { precision: 7, scale: 4 }),
  fechaCreacion: timestamp('fecha_creacion', { mode: 'string' }),
});

/** llx_facture_extrafields: campos extra de la factura (uno por factura). */
export const facturasExtrafields = tablaLegado('facture_extrafields', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkObject: int('fk_object').notNull(),
  /** JSON con los pagos: [{ idMetodo, valor, ... }]. */
  metodoPago: varchar('metodoPago', { length: 1000 }),
  /** Cambio devuelto al cliente (pesos). */
  regreso: int('regreso'),
  /** 1 electrónica, 2 POS, 3 borrador (tipo de resolución). */
  tipoFac: varchar('tipo_fac', { length: 10 }),
  /** Apertura de caja (llx_integrospos_terminal_aperturacierre.rowid) en la que se vendió. */
  fkApertura: int('fk_apertura'),
  /** Id de la venta en la base local del POS (clave de idempotencia, sin índice único). */
  refLocal: varchar('ref_local', { length: 50 }),
  /** Usuario que tiene la cotización abierta (0 = libre). */
  bloqueoUsuario: int('bloqueo_usuario'),
  /** 1 = la cotización está en un pedido; NULL = no. */
  enPedido: int('en_pedido'),
});

/** llx_bank_account: cuentas bancarias; en el POS son los métodos de pago. clos 0 = abierta. */
export const cuentasBancarias = tablaLegado('bank_account', {
  rowid: int('rowid').primaryKey().autoincrement(),
  ref: varchar('ref', { length: 12 }).notNull(),
  label: varchar('label', { length: 50 }).notNull(),
  clos: smallint('clos').notNull(),
});

/** llx_paiement_facture: parte de cada pago aplicada a cada factura. */
export const pagosFactura = tablaLegado('paiement_facture', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkPaiement: int('fk_paiement'),
  fkFacture: int('fk_facture'),
  amount: double('amount', { precision: 24, scale: 8 }),
});

/** llx_societe_remise_except: descuentos (p. ej. notas crédito) aplicados a una factura. */
export const descuentosExcepcionales = tablaLegado('societe_remise_except', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkFacture: int('fk_facture'),
  amountTtc: double('amount_ttc', { precision: 24, scale: 8 }).notNull(),
});

/**
 * llx_domicilios: pedidos facturados que se entregan a domicilio (uno por
 * factura, sin índice único en fk_facture). estado: 0 sin asignar, 1 asignado,
 * 2 entregado.
 */
export const domicilios = tablaLegado('domicilios', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkFacture: int('fk_facture').notNull(),
  direccionEntrega: varchar('direccion_entrega', { length: 250 }).notNull(),
  telefonoEntrega: varchar('telefono_entrega', { length: 40 }).notNull(),
  detalleEntrega: text('detalle_entrega').notNull(),
  numeroBolsas: int('numero_bolsas').notNull(),
  fkTipoDomicilio: int('fk_tipo_domicilio'),
  estado: int('estado').notNull(),
  fkDomiciliario: int('fk_domiciliario'),
  fechaAsignacion: datetime('fecha_asignacion', { mode: 'string' }),
  fechaEntrega: datetime('fecha_entrega', { mode: 'string' }),
  comentario: varchar('comentario', { length: 150 }),
  /** Columna JSON: se lee con CAST AS CHAR para devolverla como texto, igual que PDO. */
  auditoria: text('auditoria'),
});

/**
 * llx_facture_transacciones_datafono: transacciones del datáfono que sube el
 * POS desde su cola local. (ref_local, id_local) identifica un reenvío.
 */
export const transaccionesDatafono = tablaLegado('facture_transacciones_datafono', {
  rowid: bigint('rowid', { mode: 'number' }).primaryKey().autoincrement(),
  idLocal: int('id_local'),
  fkFacture: int('fk_facture'),
  refLocal: varchar('ref_local', { length: 50 }),
  refFactura: varchar('ref_factura', { length: 30 }),
  fkSoc: int('fk_soc'),
  fkCajaLocal: varchar('fk_caja_local', { length: 255 }),
  /** DECIMAL(24,8): llega como texto. */
  monto: decimal('monto', { precision: 24, scale: 8 }),
  mensaje: varchar('mensaje', { length: 200 }),
  responseDatafono: text('response_datafono'),
  fechaRegistro: datetime('fecha_registro', { mode: 'string' }),
  aprobado: tinyint('aprobado'),
});
