import { slugVariable } from '../disenador-formato/formato-modelo';

/** Un nivel de «Subconsulta» (payload.subconsulta, anidado en `subconsulta`). */
export interface NivelSubconsulta {
  /** Columnas de referencia del nivel de arriba (o `tabla.columna` del FROM en el primero). */
  columnas: string[];
  sql: string;
  subconsulta: NivelSubconsulta | null;
}

/** Hasta 10 niveles (el servidor no baja más). */
export const MAX_NIVELES = 10;

export function normalizarNivel(x: unknown, profundidad = 0): NivelSubconsulta | null {
  if (!x || typeof x !== 'object' || profundidad >= MAX_NIVELES) return null;
  const n = x as Record<string, unknown>;
  return {
    columnas: Array.isArray(n['columnas'])
      ? (n['columnas'] as unknown[]).filter((c): c is string => typeof c === 'string')
      : [],
    sql: typeof n['sql'] === 'string' ? n['sql'] : '',
    subconsulta: normalizarNivel(n['subconsulta'], profundidad + 1),
  };
}

/** Nombre de la variable de una columna: «Total (%)» → TOTAL ($_PADRE_TOTAL). */
export function variablePadre(columna: string): string {
  return slugVariable(columna).toUpperCase();
}

/** Columnas que darían la misma variable (se pisarían entre sí). */
export function colisiones(columnas: string[]): string[][] {
  const porVariable = new Map<string, string[]>();
  for (const c of columnas) {
    const v = variablePadre(c);
    porVariable.set(v, [...(porVariable.get(v) ?? []), c]);
  }
  return [...porVariable.values()].filter((g) => g.length > 1);
}

const REF_TABLA_COLUMNA = /^`?[A-Za-z_][A-Za-z0-9_]*`?\.`?[A-Za-z_][A-Za-z0-9_]*`?$/;

/**
 * Valores de la fila para las variables $_PADRE_: la columna del resultado, o la oculta
 * `__cdp_<slug>` de una referencia `tabla.columna`. Las fechas van como AAAA-MM-DD [hh:mm:ss].
 */
export function valoresPadre(
  columnas: string[],
  fila: Record<string, unknown>,
): Record<string, string | null> {
  const r: Record<string, string | null> = {};
  for (const c of columnas) {
    const v =
      fila[c] !== undefined && fila[c] !== null
        ? fila[c]
        : REF_TABLA_COLUMNA.test(c)
          ? fila[`__cdp_${slugVariable(c)}`]
          : undefined;
    r[variablePadre(c)] = v === undefined || v === null ? null : serializar(v);
  }
  return r;
}

function serializar(v: unknown): string {
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    const d = (n: number) => String(n).padStart(2, '0');
    const fecha = `${v.getFullYear()}-${d(v.getMonth() + 1)}-${d(v.getDate())}`;
    return v.getHours() || v.getMinutes() || v.getSeconds()
      ? `${fecha} ${d(v.getHours())}:${d(v.getMinutes())}:${d(v.getSeconds())}`
      : fecha;
  }
  return String(v);
}
