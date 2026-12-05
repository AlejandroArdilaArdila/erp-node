import { datetime, double, int, text, tinyint, varchar } from 'drizzle-orm/mysql-core';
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
  // Columnas que se llenan al crear el tercero desde el POS:
  entity: int('entity').notNull(),
  statut: tinyint('statut'),
  fkPays: int('fk_pays'),
  fkAccount: int('fk_account'),
  fkStcomm: int('fk_stcomm').notNull(),
  fkIncoterms: int('fk_incoterms'),
  datec: datetime('datec', { mode: 'string' }),
  fkUserCreat: int('fk_user_creat'),
  fkUserModif: int('fk_user_modif'),
  fkMulticurrency: int('fk_multicurrency'),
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
  /** 1 = se creó con datos del "Consumidor final" y hay que completarlo en el ERP. */
  porActualizar: int('por_actualizar'),
  /** Cupo de crédito autorizado. */
  cupoBase: double('cupo_base', { precision: 24, scale: 8 }),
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

/**
 * llx_pos_puntos_fidelizacion_detalle: lotes de puntos ganados por factura.
 * estado: 1 vigente, 3 redimido del todo, 4 redimido en parte (2 vencido).
 */
export const puntosFidelizacionDetalle = tablaLegado('pos_puntos_fidelizacion_detalle', {
  id: int('id').primaryKey().autoincrement(),
  fkClient: int('fk_client').notNull(),
  /** Factura que generó el lote. */
  fkFacture: int('fk_facture').notNull(),
  cantidadPuntos: int('cantidad_puntos').notNull(),
  fechaVencimiento: datetime('fecha_vencimiento', { mode: 'string' }),
  puntosRestante: int('puntos_restante').notNull(),
  puntosRedimidos: int('puntos_redimidos').notNull(),
  estado: int('estado').notNull(),
});

/** llx_pos_puntos_fidelizacion_redimidos: cada redención de puntos. */
export const puntosFidelizacionRedimidos = tablaLegado('pos_puntos_fidelizacion_redimidos', {
  id: int('id').primaryKey().autoincrement(),
  fkUser: int('fk_user').notNull(),
  fkClient: int('fk_client').notNull(),
  fkProduct: int('fk_product').notNull(),
  fecha: datetime('fecha', { mode: 'string' }),
  puntos: int('puntos').notNull(),
});

/** llx_socpeople: contactos de los terceros. statut 1 = activo. */
export const contactos = tablaLegado('socpeople', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkSoc: int('fk_soc'),
  firstname: varchar('firstname', { length: 50 }),
  lastname: varchar('lastname', { length: 50 }),
  email: varchar('email', { length: 255 }),
  statut: tinyint('statut'),
});

/**
 * llx_integros_usuario_proveedor: acceso de un contacto (socpeople) de un
 * tercero proveedor al portal de proveedores. `pass_crypted` es un hash estilo
 * Dolibarr y `api_key` va cifrada (dolcrypt).
 */
export const accesosProveedor = tablaLegado('integros_usuario_proveedor', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkSocpeople: int('fk_socpeople').notNull(),
  fkSoc: int('fk_soc').notNull(),
  passCrypted: varchar('pass_crypted', { length: 255 }),
  apiKey: text('api_key'),
  estado: int('estado'),
  debeCambiarClave: int('debe_cambiar_clave'),
});
