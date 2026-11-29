import { datetime, double, int, smallint, text, tinyint, varchar } from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/** llx_product: productos y servicios de Dolibarr. fk_product_type: 0 producto, 1 servicio. */
export const productos = tablaLegado('product', {
  rowid: int('rowid').primaryKey().autoincrement(),
  ref: varchar('ref', { length: 128 }).notNull(),
  label: varchar('label', { length: 255 }).notNull(),
  fkProductType: int('fk_product_type'),
  price: double('price', { precision: 24, scale: 8 }),
});

/**
 * llx_product_extrafields: campos extra del producto. `consignacion` / `retiro`
 * marcan los servicios de corresponsal bancario del POS.
 */
export const productosExtrafields = tablaLegado('product_extrafields', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkObject: int('fk_object').notNull(),
  consignacion: int('consignacion'),
  retiro: int('retiro'),
  /** Puntos de fidelización que cuesta redimir el producto. */
  cantidadPuntos: int('cantidad_puntos'),
  codigoBarras: varchar('codigo_barras', { length: 400 }),
  /** JSON con las características del producto. */
  caracteristicas: text('caracteristicas'),
});

/**
 * llx_product_codoperativos: códigos operativos del POS (módulo integrospos),
 * cada uno asociado a un producto o servicio.
 */
export const codigosOperativos = tablaLegado('product_codoperativos', {
  rowid: int('rowid').primaryKey().autoincrement(),
  codigo: varchar('codigo', { length: 50 }).notNull(),
  fkProduct: int('fk_product').notNull(),
  /** 1 aplica descuento, 0 no, NULL sin definir (filas anteriores a la columna). */
  descuento: tinyint('descuento'),
  entity: int('entity').notNull(),
  active: tinyint('active').notNull(),
  dateCreation: datetime('date_creation', { mode: 'string' }).notNull(),
});

/** llx_product_price: historial de precios por nivel (lista) de precio. */
export const preciosProducto = tablaLegado('product_price', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkProduct: int('fk_product').notNull(),
  datePrice: datetime('date_price', { mode: 'string' }).notNull(),
  priceLevel: smallint('price_level'),
  price: double('price', { precision: 24, scale: 8 }),
  priceTtc: double('price_ttc', { precision: 24, scale: 8 }),
  tvaTx: double('tva_tx', { precision: 7, scale: 4 }).notNull(),
  fkUserAuthor: int('fk_user_author'),
});
