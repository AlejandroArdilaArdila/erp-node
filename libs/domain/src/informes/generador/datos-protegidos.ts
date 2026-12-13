import { PREFIJO_LEGADO } from '@erp/database';

/**
 * Datos que el Generador de informes nunca deja consultar: credenciales, claves de pasarelas de
 * pago y la configuración global (llx_const guarda las claves de la IA, de la DIAN y del correo).
 *
 * Diferencia con Dolibarr (custom/informes/consulta_dinamica.php): allá se puede consultar
 * cualquier tabla y columna de la base. Aquí:
 *  - las tablas y columnas protegidas no aparecen en las listas ni se aceptan en las consultas;
 *  - un SQL (o expresión manual) que nombra una de ellas se rechaza;
 *  - y, por si un `SELECT *` las trae, se quitan del resultado.
 */

/** Tablas protegidas, sin el prefijo (llx_). */
const TABLAS = new Set([
  'const',
  'oauth_token',
  'oauth_state',
  'personal_access_tokens',
  'integros_user_token',
  'integrospos_bold_config',
  'integrospos_wompi_config',
  'emailcollector_emailcollector',
  'user_clicktodial',
  'societe_account',
  'informes_export_jobs',
]);

/** Tablas protegidas por su comienzo (configuración de facturación electrónica: clave técnica). */
const TABLAS_POR_PREFIJO = ['facturacione_config'];

/** Columnas protegidas en cualquier tabla. */
const COLUMNAS = new Set([
  'pass',
  'pass_crypted',
  'pass_temp',
  'pass_encoding',
  'password',
  'api_key',
  'apikey',
  'token',
  'tokenstring',
  'token_hash',
  'refresh_token',
  'pin',
  'pin_admin',
  'clave',
  'clave_tecnica',
  'share_pass',
  'llave_privada',
  'llave_secreta_boton',
  'llave_secreta_datafono',
  'llave_secreta_pagos',
  'llave_identidad_boton',
  'llave_identidad_datafono',
  'llave_identidad_pagos',
  'secreto_eventos',
  'secreto_integridad',
]);

function sinPrefijo(tabla: string, prefijo: string): string {
  const t = tabla.toLowerCase();
  const p = prefijo.toLowerCase();
  return p !== '' && t.startsWith(p) ? t.slice(p.length) : t;
}

export function tablaProtegida(tabla: string, prefijo = PREFIJO_LEGADO): boolean {
  const t = sinPrefijo(tabla, prefijo);
  // personal_access_tokens también existe sin prefijo (Laravel de apipos).
  if (TABLAS.has(t) || TABLAS.has(tabla.toLowerCase())) return true;
  return TABLAS_POR_PREFIJO.some((p) => t.startsWith(p));
}

export function columnaProtegida(columna: string): boolean {
  return COLUMNAS.has(columna.toLowerCase());
}

/** Una palabra completa (letras con tilde incluidas) sin distinguir mayúsculas. */
function aparece(texto: string, palabra: string): boolean {
  const escapada = palabra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapada}(?![\\p{L}\\p{N}_])`, 'iu').test(texto);
}

/**
 * El primer dato protegido que nombra un SQL o una expresión (o null). Revisa el texto completo,
 * comentarios y textos entre comillas incluidos: es preferible un falso positivo (se cambia el
 * alias) a dejar pasar una credencial.
 */
export function datoProtegidoEn(texto: string, prefijo = PREFIJO_LEGADO): string | null {
  for (const t of TABLAS) {
    if (aparece(texto, `${prefijo}${t}`) || aparece(texto, t === 'const' ? `${prefijo}const` : t)) {
      return `${prefijo}${t}`;
    }
  }
  for (const p of TABLAS_POR_PREFIJO) {
    const m = new RegExp(`(?<![\\p{L}\\p{N}_])${prefijo}${p}[A-Za-z0-9_]*`, 'iu').exec(texto);
    if (m) return m[0];
  }
  for (const c of COLUMNAS) if (aparece(texto, c)) return c;
  return null;
}
