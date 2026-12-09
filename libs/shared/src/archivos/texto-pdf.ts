/**
 * Las fuentes estándar del PDF (Helvetica) solo tienen Windows-1252: lo demás (emojis, otros
 * alfabetos) se cambia por "?" para que no salga basura.
 */
const EXTRA_1252 = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ']);
/** Signos frecuentes fuera de Windows-1252 con un equivalente legible. */
const EQUIVALENTES: Record<string, string> = {
  '−': '-',
  '≥': '>=',
  '≤': '<=',
  '≠': '<>',
  '↔': '<->',
};
export function textoPdf(texto: string): string {
  return [...texto]
    .map((c) => {
      if (c in EQUIVALENTES) return EQUIVALENTES[c];
      const n = c.codePointAt(0) ?? 0;
      return (n >= 0x20 && n <= 0x7e) || (n >= 0xa0 && n <= 0xff) || c === '\n' || EXTRA_1252.has(c)
        ? c
        : '?';
    })
    .join('');
}
