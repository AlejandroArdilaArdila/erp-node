import { SUSTITUCIONES_DOLIBARR } from './sustituciones-dolibarr.datos.js';

const TRADUCCIONES: Readonly<Record<string, string>> = SUSTITUCIONES_DOLIBARR.traducciones;

/**
 * Traducción es_CO de Dolibarr (instantánea generada del PHP real) de una clave como
 * `PaymentTypeLIQ` o `PaymentCondition30D`; null si Dolibarr no la tiene.
 */
export function traduccionDolibarr(clave: string): string | null {
  return Object.hasOwn(TRADUCCIONES, clave) ? (TRADUCCIONES[clave] ?? null) : null;
}
