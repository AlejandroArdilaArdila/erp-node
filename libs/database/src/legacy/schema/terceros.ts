import { datetime, double, int, tinyint, varchar } from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/** llx_societe: terceros (clientes y proveedores). */
export const terceros = tablaLegado('societe', {
  rowid: int('rowid').primaryKey().autoincrement(),
  nom: varchar('nom', { length: 128 }),
  tvaIntra: varchar('tva_intra', { length: 20 }),
  phone: varchar('phone', { length: 30 }),
  fournisseur: tinyint('fournisseur'),
  /** 1 activo, 0 cerrado. */
  status: tinyint('status'),
  /** > 0 = es cliente (1 cliente, 2 prospecto, 3 ambos). */
  client: tinyint('client'),
  codeClient: varchar('code_client', { length: 24 }),
  fkTypent: int('fk_typent'),
  address: varchar('address', { length: 255 }),
  email: varchar('email', { length: 128 }),
  /** Documento (NIT / cédula). */
  siren: varchar('siren', { length: 128 }),
  /** Código DIAN de la ciudad (= llx_c_ciudades_fe.code). */
  zip: varchar('zip', { length: 25 }),
  /** rowid de llx_c_ciudades_fe, como texto. */
  town: varchar('town', { length: 50 }),
  fkDepartement: int('fk_departement'),
  tvaAssuj: tinyint('tva_assuj'),
  /** Tipo de documento. */
  siret: varchar('siret', { length: 128 }),
  priceLevel: int('price_level'),
  /** Descuento global del cliente (%). */
  remiseClient: double('remise_client'),
  modeReglement: int('mode_reglement'),
  condReglement: tinyint('cond_reglement'),
  /** Código CIIU de la actividad económica. */
  ape: varchar('ape', { length: 128 }),
});

/** llx_societe_commerciaux: vendedores (usuarios) asignados a un tercero. */
export const tercerosComerciales = tablaLegado('societe_commerciaux', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkSoc: int('fk_soc'),
  fkUser: int('fk_user'),
});

/** llx_societe_extrafields: campos extra del tercero (uno por tercero). */
export const tercerosExtrafields = tablaLegado('societe_extrafields', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkObject: int('fk_object').notNull(),
  aplicaPuntos: int('aplica_puntos'),
  venderSinCupon: int('vender_sin_cupon'),
  venderConFacturasVencidas: int('vender_con_facturas_vencidas'),
  /** rowid de llx_c_clasificacion_tributaria, como texto. */
  clasificacionTributaria: varchar('clasificacion_tributaria', { length: 255 }),
  retefuente: int('retefuente'),
  reteica: int('reteica'),
  reteiva: int('reteiva'),
  fkReteiva: int('fk_reteiva'),
});

/** llx_pos_puntos_fidelizacion: resumen de puntos de fidelización por cliente. */
export const puntosFidelizacion = tablaLegado('pos_puntos_fidelizacion', {
  id: int('id').primaryKey().autoincrement(),
  fkClient: int('fk_client').notNull(),
  historicoPuntos: int('historico_puntos').notNull(),
  /** Puntos redimibles (sic: "acomulados" en la base). */
  puntosAcomulados: int('puntos_acomulados').notNull(),
  proximosVencer: int('proximos_vencer').notNull(),
  fechaVencimiento: datetime('fecha_vencimiento', { mode: 'string' }),
});
