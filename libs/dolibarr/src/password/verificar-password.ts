import { createHash, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

/**
 * Datos de contraseña de un usuario de `llx_user`.
 *  - `passCrypted`: columna `pass_crypted` (bcrypt en Dolibarr moderno, MD5 en instalaciones viejas).
 *  - `passPlano`: columna `pass` (texto plano; solo en configuraciones inseguras).
 */
export interface CredencialesDolibarr {
  passCrypted: string | null;
  passPlano: string | null;
}

function igualesSeguro(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Réplica de `AuthService::verifyPassword` de apipos:
 *  1. bcrypt (`$2y$`, `$2a$`, `$2b$`) → bcrypt.compare
 *  2. MD5 de 32 hex → comparación en tiempo constante
 *  3. Texto plano en `pass` → comparación en tiempo constante (último recurso)
 *
 * Diferencia conocida: PHP `password_verify` también acepta argon2. Dolibarr
 * usa bcrypt por defecto; si aparece un hash `$argon2...` se rechaza y se
 * debe agregar soporte (ver docs/adr/0003).
 */
export async function verificarPasswordDolibarr(
  password: string,
  credenciales: CredencialesDolibarr,
): Promise<boolean> {
  const hash = credenciales.passCrypted ?? '';

  if (/^\$2[aby]\$\d{2}\$/.test(hash)) {
    // bcryptjs no reconoce el prefijo $2y$ de PHP; es el mismo algoritmo que $2b$.
    return bcrypt.compare(password, hash.replace(/^\$2y\$/, '$2b$'));
  }

  if (hash.startsWith('$argon2')) {
    return false;
  }

  if (/^[a-f0-9]{32}$/i.test(hash)) {
    const md5 = createHash('md5').update(password, 'utf8').digest('hex');
    return igualesSeguro(hash.toLowerCase(), md5);
  }

  const plano = credenciales.passPlano ?? '';
  if (plano !== '') {
    return igualesSeguro(plano, password);
  }

  return false;
}

/**
 * Réplica de `dol_verifyHash()` de Dolibarr (MAIN_SECURITY_HASH_ALGO =
 * password_hash), como `IntegrosoneService::verificarHash` de apipos: el
 * algoritmo se deduce de la forma del hash.
 *  - `$…` → `password_verify` (bcrypt; argon2 se rechaza, ver arriba);
 *  - 32 caracteres → md5; 40 → sha1(md5). Comparación exacta (como
 *    `hash_equals`: un hash en mayúsculas no coincide).
 * Sin texto plano: a diferencia de `llx_user`, estos accesos no tienen `pass`.
 */
export async function verificarHashDolibarr(clave: string, hash: string): Promise<boolean> {
  if (hash === '') return false;
  if (hash.startsWith('$')) {
    if (!/^\$2[aby]\$\d{2}\$/.test(hash)) return false;
    return bcrypt.compare(clave, hash.replace(/^\$2y\$/, '$2b$'));
  }
  const md5 = createHash('md5').update(clave, 'utf8').digest('hex');
  if (hash.length === 32) return igualesSeguro(hash, md5);
  if (hash.length === 40) {
    return igualesSeguro(hash, createHash('sha1').update(md5, 'utf8').digest('hex'));
  }
  return false;
}
