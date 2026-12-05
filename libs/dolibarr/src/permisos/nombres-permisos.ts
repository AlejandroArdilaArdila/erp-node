import { CATALOGO_PERMISOS } from './catalogo-permisos.datos.js';

/**
 * Nombres que muestra la ficha de permisos, como `user/perms.php` de Dolibarr: el texto traducido
 * `Permission<id>` (es_CO, luego es_ES) y, si no existe, el `libelle` de llx_rights_def (los
 * módulos propios ya lo traen en español).
 */
export function nombrePermiso(id: number, libelle: string | null): string {
  return (
    TRADUCCIONES_PROPIAS[id] ?? CATALOGO_PERMISOS.permisos[String(id)] ?? libelle ?? `Permiso ${id}`
  );
}

/** Permisos que Dolibarr o los módulos propios solo traen en inglés. */
const TRADUCCIONES_PROPIAS: Record<number, string> = {
  513: 'Crear / modificar pagos de salarios',
  535: 'Leer precios de proveedores',
  4000051: 'Usar el POS',
  4000052: 'Usar el backend del POS',
  600001: 'Leer registros de nómina',
  600002: 'Leer liquidaciones',
  600003: 'Crear / modificar registros de nómina',
  600004: 'Crear / modificar liquidaciones',
  600005: 'Eliminar registros de nómina',
  600006: 'Eliminar liquidaciones',
};

/**
 * Nombres más claros para los módulos propios (sus descriptores solo traen el nombre técnico,
 * "Integrospos", "Nomina"…); coinciden con el menú de la aplicación web.
 */
const NOMBRES_PROPIOS: Record<string, string> = {
  integrospos: 'Punto de venta (Integros POS)',
  integros: 'Íntegros: contabilidad y configuración',
  informes: 'Informes',
  nomina: 'Nómina',
  precios: 'Precios',
  gastosviaticos: 'Gastos y viáticos',
  integrosewm: 'Bodega (EWM)',
  integrosecommerce: 'Comercio electrónico',
  integrostime: 'Control de tiempo laboral',
  revolutionpro: 'Tema visual (Revolution Pro)',
  user: 'Usuarios y grupos',
};

/** Nombre del módulo de un permiso (columna `module` de llx_rights_def). */
export function nombreModulo(modulo: string): string {
  return NOMBRES_PROPIOS[modulo] ?? CATALOGO_PERMISOS.modulos[modulo]?.nombre ?? modulo;
}
