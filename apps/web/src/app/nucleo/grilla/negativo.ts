/**
 * Valor de una celda numérica menor que cero: número o texto decimal de la API ("-1200.00"). Solo
 * se mira el signo (para pintarlo en rojo), no se hace aritmética con él.
 */
export function esNegativo(valor: unknown): boolean {
  if (typeof valor === 'number') return valor < 0 && Number.isFinite(valor);
  if (typeof valor === 'string') return /^\s*-\s*\d*\.?\d*[1-9]/.test(valor);
  return false;
}

/** Valor de un campo con ruta ("tercero.saldo") en una fila. */
export function valorDeCampo(fila: unknown, campo: string): unknown {
  let v: unknown = fila;
  for (const parte of campo.split('.')) {
    if (v === null || typeof v !== 'object') return undefined;
    v = (v as Record<string, unknown>)[parte];
  }
  return v;
}
