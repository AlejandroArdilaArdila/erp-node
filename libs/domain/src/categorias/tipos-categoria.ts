/**
 * Tipos de categoría que maneja la aplicación web (Categorie::MAP_ID de Dolibarr) y cómo se llega a
 * sus elementos: tabla de vínculo, columna, tabla del elemento y el texto con que se muestra.
 *
 * Los fragmentos SQL son constantes del código (nunca vienen de la petición) y usan el alias `o`
 * para la tabla del elemento.
 */
export interface TipoCategoria {
  /** Clave de la API (/api/web/categorias?tipo=producto). */
  clave: ClaveTipoCategoria;
  /** llx_categorie.type */
  tipo: number;
  titulo: string;
  /** Icono de Material Symbols. */
  icono: string;
  /** Constantes de módulo: el tipo se ofrece si alguna está encendida (vacío: siempre). */
  modulos: string[];
  /** Tabla de vínculo sin prefijo (llx_categorie_product) y su columna del elemento. */
  vinculo: string;
  columna: string;
  /** Tabla del elemento sin prefijo. */
  tabla: string;
  /** Texto principal y secundario (SQL sobre `o`). */
  principal: string;
  secundario: string;
  /** 1 si el elemento está activo (SQL sobre `o`). */
  activo: string;
  /** Condición extra para ofrecer elementos (SQL sobre `o`), además de la entidad. */
  filtro: string | null;
  /** Columna de entidad del elemento (null: no tiene). */
  entidad: string | null;
  /** Permiso para ver los elementos y para agregarlos o quitarlos (además de categorie.creer). */
  permisoVer: string;
  permisoVincular: string;
}

export const CLAVES_TIPO = [
  'producto',
  'proveedor',
  'cliente',
  'contacto',
  'cuenta',
  'usuario',
  'bodega',
] as const;
export type ClaveTipoCategoria = (typeof CLAVES_TIPO)[number];

const nombrePersona = `TRIM(CONCAT_WS(' ', o.firstname, o.lastname))`;

export const TIPOS_CATEGORIA: readonly TipoCategoria[] = [
  {
    clave: 'producto',
    tipo: 0,
    titulo: 'Productos y servicios',
    icono: 'sell',
    modulos: ['MAIN_MODULE_PRODUCT', 'MAIN_MODULE_SERVICE'],
    vinculo: 'categorie_product',
    columna: 'fk_product',
    tabla: 'product',
    principal: 'o.ref',
    secundario: 'o.label',
    activo: 'o.tosell',
    filtro: null,
    entidad: 'o.entity',
    permisoVer: 'produit.lire',
    permisoVincular: 'produit.creer',
  },
  {
    clave: 'proveedor',
    tipo: 1,
    titulo: 'Proveedores',
    icono: 'local_shipping',
    modulos: ['MAIN_MODULE_FOURNISSEUR'],
    vinculo: 'categorie_fournisseur',
    columna: 'fk_soc',
    tabla: 'societe',
    principal: 'o.nom',
    secundario: 'o.code_fournisseur',
    activo: 'o.status',
    filtro: 'o.fournisseur = 1',
    entidad: 'o.entity',
    permisoVer: 'societe.lire',
    permisoVincular: 'societe.creer',
  },
  {
    clave: 'cliente',
    tipo: 2,
    titulo: 'Clientes',
    icono: 'storefront',
    modulos: ['MAIN_MODULE_SOCIETE'],
    vinculo: 'categorie_societe',
    columna: 'fk_soc',
    tabla: 'societe',
    principal: 'o.nom',
    secundario: 'o.code_client',
    activo: 'o.status',
    // Clientes y clientes potenciales (client 1, 2 y 3), como el selector de Dolibarr.
    filtro: 'o.client IN (1, 2, 3)',
    entidad: 'o.entity',
    permisoVer: 'societe.lire',
    permisoVincular: 'societe.creer',
  },
  {
    clave: 'contacto',
    tipo: 4,
    titulo: 'Contactos',
    icono: 'contacts',
    modulos: ['MAIN_MODULE_SOCIETE'],
    vinculo: 'categorie_contact',
    columna: 'fk_socpeople',
    tabla: 'socpeople',
    principal: nombrePersona,
    secundario: 'o.email',
    activo: 'o.statut',
    filtro: null,
    entidad: 'o.entity',
    permisoVer: 'societe.contact.lire',
    permisoVincular: 'societe.contact.creer',
  },
  {
    clave: 'cuenta',
    tipo: 5,
    titulo: 'Cuentas bancarias',
    icono: 'account_balance',
    modulos: ['MAIN_MODULE_BANQUE'],
    vinculo: 'categorie_account',
    columna: 'fk_account',
    tabla: 'bank_account',
    principal: 'o.label',
    secundario: 'o.ref',
    activo: '(o.clos = 0)',
    filtro: null,
    entidad: 'o.entity',
    permisoVer: 'banque.lire',
    permisoVincular: 'banque.configurer',
  },
  {
    clave: 'usuario',
    tipo: 7,
    titulo: 'Usuarios',
    icono: 'person',
    modulos: [],
    vinculo: 'categorie_user',
    columna: 'fk_user',
    tabla: 'user',
    principal: `COALESCE(NULLIF(${nombrePersona}, ''), o.login)`,
    secundario: 'o.login',
    activo: 'o.statut',
    filtro: null,
    entidad: 'o.entity',
    permisoVer: 'user.user.lire',
    permisoVincular: 'user.user.creer',
  },
  {
    clave: 'bodega',
    tipo: 9,
    titulo: 'Bodegas',
    icono: 'warehouse',
    modulos: ['MAIN_MODULE_STOCK'],
    vinculo: 'categorie_warehouse',
    columna: 'fk_warehouse',
    tabla: 'entrepot',
    principal: 'o.ref',
    secundario: 'o.lieu',
    activo: 'o.statut',
    filtro: null,
    entidad: 'o.entity',
    permisoVer: 'stock.lire',
    permisoVincular: 'stock.creer',
  },
];

export function tipoPorClave(clave: string): TipoCategoria | undefined {
  return TIPOS_CATEGORIA.find((t) => t.clave === clave);
}

export function tipoPorNumero(tipo: number): TipoCategoria | undefined {
  return TIPOS_CATEGORIA.find((t) => t.tipo === tipo);
}
