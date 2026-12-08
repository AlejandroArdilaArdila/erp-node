/**
 * Validaciones de entrada que comparten los bloques de nómina (las fechas están en fechas.ts).
 */

/**
 * Hora HH:MM o HH:MM:SS válida (00:00 a 23:59), normalizada a HH:MM:SS para una columna TIME;
 * null si no es válida.
 */
export function horaValida(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(v.trim());
  return m ? `${m[1]}:${m[2]}:${m[3] ?? '00'}` : null;
}
