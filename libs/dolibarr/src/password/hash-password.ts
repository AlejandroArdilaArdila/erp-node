import bcrypt from 'bcryptjs';

/** Coste de bcrypt de PHP `password_hash(…, PASSWORD_DEFAULT)` (el que usa Dolibarr). */
const COSTE = 10;

/**
 * Réplica de `dol_hash($clave)` de Dolibarr con MAIN_SECURITY_HASH_ALGO = password_hash (lo que
 * guarda User::setPassword en `pass_crypted`): bcrypt de coste 10 con el prefijo `$2y$` de PHP.
 * bcryptjs genera `$2b$`, que es el mismo algoritmo con otro nombre; se cambia el prefijo para que
 * el hash sea idéntico en forma a los que ya tiene la base y PHP lo verifique sin sorpresas.
 */
export async function hashPasswordDolibarr(clave: string): Promise<string> {
  const hash = await bcrypt.hash(clave, COSTE);
  return hash.replace(/^\$2[ab]\$/, '$2y$');
}
