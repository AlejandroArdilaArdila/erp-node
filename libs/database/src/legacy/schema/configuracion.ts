import { double, int, smallint, text, tinyint, varchar } from 'drizzle-orm/mysql-core';
import { tablaLegado } from './tabla-legado.js';

/** llx_const: constantes de configuración de Dolibarr (por entidad; 0 = global). */
export const constantes = tablaLegado('const', {
  rowid: int('rowid').primaryKey().autoincrement(),
  name: varchar('name', { length: 180 }).notNull(),
  entity: int('entity').notNull(),
  value: text('value').notNull(),
});

/** llx_overwrite_trans: traducciones cambiadas desde la configuración (MAIN_ENABLE_OVERWRITE_TRANSLATION). */
export const traduccionesPropias = tablaLegado('overwrite_trans', {
  rowid: int('rowid').primaryKey().autoincrement(),
  entity: int('entity').notNull(),
  lang: varchar('lang', { length: 5 }),
  transkey: varchar('transkey', { length: 128 }).notNull(),
  transvalue: text('transvalue'),
});

/** llx_c_ciudades_fe: ciudades y departamentos con su código DIAN (módulo integrospos). */
export const ciudadesFe = tablaLegado('c_ciudades_fe', {
  rowid: int('rowid').primaryKey().autoincrement(),
  code: varchar('code', { length: 5 }),
  zip: varchar('zip', { length: 10 }).notNull(),
  codeDepto: varchar('code_depto', { length: 5 }),
  depto: varchar('depto', { length: 180 }).notNull(),
  ciudad: varchar('ciudad', { length: 180 }).notNull(),
  active: tinyint('active').notNull(),
});

/** llx_extrafields: definición de los campos adicionales de Dolibarr. */
export const definicionesExtrafield = tablaLegado('extrafields', {
  rowid: int('rowid').primaryKey().autoincrement(),
  name: varchar('name', { length: 64 }).notNull(),
  elementtype: varchar('elementtype', { length: 64 }).notNull(),
  /** Parámetros con serialize() de PHP, p. ej. las opciones de una lista. */
  param: text('param'),
});

/** llx_c_tva: tarifas de IVA por país (fk_pays 70 = Colombia). */
export const tarifasIva = tablaLegado('c_tva', {
  rowid: int('rowid').primaryKey().autoincrement(),
  fkPays: int('fk_pays').notNull(),
  code: varchar('code', { length: 10 }),
  taux: double('taux').notNull(),
  localtax1: varchar('localtax1', { length: 20 }).notNull(),
  localtax1Type: varchar('localtax1_type', { length: 10 }).notNull(),
  active: tinyint('active').notNull(),
});

/** llx_c_units: unidades de medida (peso, volumen, tamaño...). */
export const unidadesMedida = tablaLegado('c_units', {
  rowid: int('rowid').primaryKey().autoincrement(),
  scale: int('scale'),
  shortLabel: varchar('short_label', { length: 5 }),
  /** Clave de traducción ('hour', 'WeightUnitkg') o texto propio ('unidades'). */
  label: varchar('label', { length: 128 }),
  unitType: varchar('unit_type', { length: 10 }),
});

/** llx_c_codigos_ciiu: actividades económicas (CIIU). `codigo` puede repetirse. */
export const codigosCiiu = tablaLegado('c_codigos_ciiu', {
  rowid: int('rowid').primaryKey().autoincrement(),
  codigo: varchar('codigo', { length: 8 }).notNull(),
  agrupacion: int('agrupacion'),
});

/** llx_c_paiement: medios de pago de Dolibarr. */
export const mediosPago = tablaLegado('c_paiement', {
  id: int('id').primaryKey().autoincrement(),
  libelle: varchar('libelle', { length: 128 }),
});

/** llx_c_payment_term: condiciones (términos) de pago. */
export const terminosPago = tablaLegado('c_payment_term', {
  rowid: int('rowid').primaryKey().autoincrement(),
  libelle: varchar('libelle', { length: 255 }),
  /** Días de plazo. */
  nbjour: smallint('nbjour'),
});

/** llx_c_clasificacion_tributaria: clasificaciones tributarias de los terceros. */
export const clasificacionesTributarias = tablaLegado('c_clasificacion_tributaria', {
  rowid: int('rowid').primaryKey().autoincrement(),
  label: varchar('label', { length: 300 }).notNull(),
});

/**
 * llx_integros_exclusiones_grupo_cuenta: grupos de retención (9 ICA, 10 IVA,
 * 11 Fuente) que no se aplican a una clasificación tributaria.
 */
export const exclusionesGrupoCuenta = tablaLegado('integros_exclusiones_grupo_cuenta', {
  rowid: int('rowid').primaryKey().autoincrement(),
  ambito: varchar('ambito', { length: 10 }).notNull(),
  fkClasificacionTributaria: int('fk_clasificacion_tributaria').notNull(),
  fkGrupoCuenta: int('fk_grupo_cuenta').notNull(),
  aplicaVenta: tinyint('aplica_venta'),
  active: tinyint('active'),
});

/** llx_c_departamento: departamentos de Colombia (diccionario de Integros). */
export const departamentos = tablaLegado('c_departamento', {
  rowid: int('rowid').primaryKey().autoincrement(),
  departamento: varchar('departamento', { length: 100 }),
  departamentoCode: varchar('departamento_code', { length: 10 }),
  active: smallint('active'),
});

/** llx_c_actividad_economica_ica: actividades económicas para el ICA (tarifa y base en UVT). */
export const actividadesIca = tablaLegado('c_actividad_economica_ica', {
  rowid: int('rowid').primaryKey().autoincrement(),
  agrupacion: int('agrupacion').notNull(),
  tarifa: double('tarifa', { precision: 24, scale: 2 }).notNull(),
  /** Base imponible en UVT. */
  baseImponible: double('base_imponible', { precision: 24, scale: 2 }).notNull(),
  active: smallint('active'),
});

/** llx_c_uvt: valor de la UVT por año. */
export const uvt = tablaLegado('c_uvt', {
  rowid: int('rowid').primaryKey().autoincrement(),
  valor: int('valor').notNull(),
  anio: int('anio').notNull(),
});
