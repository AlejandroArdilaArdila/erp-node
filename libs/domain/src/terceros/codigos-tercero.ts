/** Pesos DIAN del dígito de verificación, del dígito de la derecha hacia la izquierda. */
const PESOS_DV = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

/**
 * Dígito de verificación DIAN de un NIT (módulo 11). Ignora puntos, guiones y espacios; devuelve
 * null si no quedan solo dígitos o si son más de 15.
 *
 * Corrige getDV de integros (lib/dian_invoice.lib.php), que con puntos, guiones o más de 15 dígitos
 * daba un DV equivocado.
 */
export function digitoVerificacion(nit: string | null): number | null {
  const limpio = (nit ?? '').replace(/[\s.,-]/g, '');
  if (!/^\d{1,15}$/.test(limpio)) return null;
  let suma = 0;
  for (let i = 0; i < limpio.length; i++) {
    suma += Number(limpio[limpio.length - 1 - i]) * (PESOS_DV[i] ?? 0);
  }
  const residuo = suma % 11;
  return residuo > 1 ? 11 - residuo : residuo;
}

/**
 * Número de identificación como se guarda: sin espacios y sin puntos de miles. Los documentos con
 * letras (pasaporte, NIT extranjero) se dejan en mayúsculas.
 */
export function normalizarDocumento(documento: string | null): string | null {
  if (documento === null) return null;
  const limpio = documento.replace(/[\s.]/g, '').toUpperCase();
  return limpio === '' ? null : limpio;
}

/** Prefijos de mod_codeclient_monkey (configuración de esta instalación). */
export const PREFIJO_CLIENTE = 'CU';
export const PREFIJO_PROVEEDOR = 'SU';

/**
 * Siguiente código de mod_codeclient_monkey: prefijo + yymm (hora local) + '-' + consecutivo de 5
 * dígitos (sin relleno desde 99999). El consecutivo es el mayor de TODOS los códigos con ese
 * prefijo + 1, no se reinicia cada mes (así lo hace Dolibarr; se mantiene para no repetir códigos).
 */
export function siguienteCodigoTercero(prefijo: string, max: number, ahora: Date): string {
  const yy = String(ahora.getFullYear() % 100).padStart(2, '0');
  const mm = String(ahora.getMonth() + 1).padStart(2, '0');
  const num = max >= 99_999 ? String(max + 1) : String(max + 1).padStart(5, '0');
  return `${prefijo}${yy}${mm}-${num}`;
}
