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
