import { ENTIDADES_HTML401 } from './entidades-html.js';

/** Puntos de código que html_entity_decode() de PHP acepta en una entidad numérica (HTML 4.01). */
function codigoPermitido(c: number): boolean {
  return (
    c === 0x9 ||
    c === 0xa ||
    c === 0xd ||
    (c >= 0x20 && c <= 0x7e) ||
    (c >= 0xa0 && c <= 0xd7ff) ||
    (c >= 0xe000 && c <= 0x10ffff)
  );
}

/**
 * `html_entity_decode($texto)` de PHP 8 (ENT_QUOTES | ENT_SUBSTITUTE |
 * ENT_HTML401, UTF-8): entidades con nombre de HTML 4.01 (sensibles a
 * mayúsculas, con `;`) y numéricas decimales o hexadecimales. Una sola pasada.
 */
export function phpHtmlEntityDecode(texto: string): string {
  return texto.replace(
    /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([A-Za-z0-9]+));/g,
    (entidad, dec, hex, nombre) => {
      if (nombre !== undefined) return ENTIDADES_HTML401[nombre as string] ?? entidad;
      const codigo = dec !== undefined ? Number(dec) : parseInt(hex as string, 16);
      return Number.isSafeInteger(codigo) && codigoPermitido(codigo)
        ? String.fromCodePoint(codigo)
        : entidad;
    },
  );
}

/** `strtolower()` de PHP 8.2+: solo letras ASCII. */
export function phpStrtolower(texto: string): string {
  return texto.replace(/[A-Z]/g, (l) => l.toLowerCase());
}

/** `ucfirst()` de PHP 8.2+: solo si el primer byte es una letra ASCII. */
export function phpUcfirst(texto: string): string {
  return /^[a-z]/.test(texto) ? texto[0].toUpperCase() + texto.slice(1) : texto;
}

const esDigito = (c: number) => c >= 0x30 && c <= 0x39;
const esEspacio = (c: number) => c === 0x20 || (c >= 0x09 && c <= 0x0d);
const mayuscula = (c: number) => (c >= 0x61 && c <= 0x7a ? c - 0x20 : c);

/**
 * `strnatcasecmp()` de PHP 8 (strnatcmp_ex con fold_case), sobre los bytes
 * UTF-8: orden "natural" (los números se comparan por valor), sin distinguir
 * mayúsculas ASCII. Es el orden de `sortBy(..., SORT_NATURAL | SORT_FLAG_CASE)`
 * de Laravel. Devuelve -1, 0 o 1.
 */
export function phpStrnatcasecmp(a: string, b: string): number {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  if (x.length === 0 || y.length === 0) {
    return x.length === y.length ? 0 : x.length > y.length ? 1 : -1;
  }
  // Fuera del final se lee 0, como el NUL de la zend_string.
  const en = (buf: Buffer, i: number) => (i < buf.length ? buf[i] : 0);
  let i = 0;
  let j = 0;
  let inicio = true;
  for (;;) {
    let ca = en(x, i);
    let cb = en(y, j);
    while (inicio && ca === 0x30 && i + 1 < x.length && esDigito(x[i + 1])) ca = en(x, ++i);
    while (inicio && cb === 0x30 && j + 1 < y.length && esDigito(y[j + 1])) cb = en(y, ++j);
    inicio = false;
    while (esEspacio(ca)) ca = en(x, ++i);
    while (esEspacio(cb)) cb = en(y, ++j);

    if (esDigito(ca) && esDigito(cb)) {
      const fraccion = ca === 0x30 || cb === 0x30;
      let resultado = 0;
      if (fraccion) {
        for (; ; i++, j++) {
          const finA = i >= x.length || !esDigito(x[i]);
          const finB = j >= y.length || !esDigito(y[j]);
          if (finA && finB) break;
          if (finA) return -1;
          if (finB) return 1;
          if (x[i] !== y[j]) return x[i] < y[j] ? -1 : 1;
        }
      } else {
        for (; ; i++, j++) {
          const finA = i >= x.length || !esDigito(x[i]);
          const finB = j >= y.length || !esDigito(y[j]);
          if (finA && finB) break;
          if (finA) return -1;
          if (finB) return 1;
          if (resultado === 0 && x[i] !== y[j]) resultado = x[i] < y[j] ? -1 : 1;
        }
        if (resultado !== 0) return resultado;
      }
      if (i >= x.length && j >= y.length) return 0;
      if (i >= x.length) return -1;
      if (j >= y.length) return 1;
      ca = x[i];
      cb = y[j];
    }
    ca = mayuscula(ca);
    cb = mayuscula(cb);
    if (ca !== cb) return ca < cb ? -1 : 1;
    i++;
    j++;
    if (i >= x.length && j >= y.length) return 0;
    if (i >= x.length) return -1;
    if (j >= y.length) return 1;
  }
}
