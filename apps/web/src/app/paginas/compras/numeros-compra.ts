/** Decimal escrito por el usuario (coma o punto como separador decimal, sin miles). */
const DECIMAL = /^\d{1,15}([.,]\d{1,8})?$/;

/** El texto como lo espera el servidor: sin espacios y con punto decimal. */
export const aDecimal = (t: string): string => t.trim().replace(',', '.');

/** Decimal válido; `positivo`: mayor que cero; `maximo`: tope incluido (p. ej. 100 en %). */
export function decimalValido(
  t: string,
  opciones: { positivo?: boolean; maximo?: number } = {},
): boolean {
  const v = t.trim();
  if (!DECIMAL.test(v)) return false;
  const n = Number(aDecimal(v));
  return (!opciones.positivo || n > 0) && (opciones.maximo === undefined || n <= opciones.maximo);
}

/** Decimal sin ceros de más ("24.00000000" → "24", "1.50" → "1.5"), para los campos editables. */
export function decimalCorto(t: string): string {
  return t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t;
}
