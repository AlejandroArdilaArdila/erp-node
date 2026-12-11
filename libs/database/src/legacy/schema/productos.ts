import {
  datetime,
  decimal,
  double,
  int,
  smallint,
  text,
  tinyint,
  varchar,
} from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/** llx_product: productos y servicios de Dolibarr. fk_product_type: 0 producto, 1 servicio. */
export const productos = tablaLegado('product', {
  rowid: int('rowid').primaryKey().autoincrement(),
  ref: varchar('ref', { length: 128 }).notNull(),
  label: varchar('label', { length: 255 }).notNull(),
  fkProductType: int('fk_product_type'),
  price: double('price', { precision: 24, scale: 8 }),
  priceTtc: double('price_ttc', { precision: 24, scale: 8 }),
  tvaTx: double('tva_tx', { precision: 7, scale: 4 }),
  /** 1 = se maneja por lotes. */
  tobatch: tinyint('tobatch'),
  description: text('description'),
  barcode: varchar('barcode', { length: 180 }),
  stock: double('stock'),
  /** Precio de costo (NULL = sin precio de costo: cuenta el PMP). Leer con CAST a DECIMAL. */
  costPrice: double('cost_price', { precision: 24, scale: 8 }),
  /** Precio medio ponderado. Leer con CAST a DECIMAL. */
  pmp: double('pmp', { precision: 24, scale: 8 }),
  /** Duración de un servicio: número + unidad ('8h', '30mn'). */
  duration: varchar('duration', { length: 6 }),
});

/** llx_product_barcode: códigos de barras adicionales del producto. */
export const codigosBarraProducto = tablaLegado('product_barcode', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkProduct: int('fk_product').notNull(),
  barcode: varchar('barcode', { length: 20 }).notNull(),
});

/** llx_product_stock: existencias por producto y almacén (`reel` es DOUBLE). */
export const stockProductos = tablaLegado('product_stock', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkProduct: int('fk_product').notNull(),
  fkEntrepot: int('fk_entrepot').notNull(),
  reel: double('reel'),
});

/**
 * llx_integros_product_impuestos_extra: impuestos adicionales del producto.
 * fk_type: 1 IBUA, 2 ICL, 3 ADV, 4 ICUI, 5 al consumo, 6 otros. estado 1 = activo.
 */
export const impuestosExtraProducto = tablaLegado('integros_product_impuestos_extra', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkProduct: int('fk_product').notNull(),
  fkType: int('fk_type').notNull(),
  estado: tinyint('estado').notNull(),
  /** DECIMAL(5,2): llega como texto. */
  tarifa: decimal('tarifa', { precision: 5, scale: 2 }),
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

/** llx_integros_producto_cliente: productos asignados a un cliente (catálogo de la app de pedidos). */
export const productosCliente = tablaLegado('integros_producto_cliente', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkSoc: int('fk_soc').notNull(),
  fkProduct: int('fk_product').notNull(),
  referencia: varchar('referencia', { length: 30 }),
  nombre: varchar('nombre', { length: 255 }),
  cantidadTipica: double('cantidad_tipica', { precision: 24, scale: 8 }),
  fechaCreacion: datetime('fecha_creacion', { mode: 'string' }),
});
