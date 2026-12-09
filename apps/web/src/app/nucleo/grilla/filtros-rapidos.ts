import type { FiltroColumna } from './filtros';

/**
 * Filtros rápidos de un listado: botones que ponen de una vez los filtros de una o varias columnas
 * (p. ej. "Notas crédito" = tipo nota crédito; "Pendientes de pago" = estado pendiente o parcial) y
 * segmentos de fecha (hoy, esta semana, este mes…) sobre la columna de fecha. Ponen los mismos
 * filtros que las columnas: se ven en la barra de filtros y se quitan igual.
 */
export interface OpcionRapida {
  etiqueta: string;
  /** Filtro de cada columna que toca la opción; null = sin filtro en esa columna. */
  filtros: Record<string, FiltroColumna | null>;
}

export type SegmentoFecha =
  | 'todo'
  | 'hoy'
  | 'semana'
  | 'mes'
  | 'mes-anterior'
  | 'trimestre'
  | 'anio';

export const SEGMENTOS_FECHA: ReadonlyArray<{ id: SegmentoFecha; etiqueta: string }> = [
  { id: 'todo', etiqueta: 'Todas las fechas' },
  { id: 'hoy', etiqueta: 'Hoy' },
  { id: 'semana', etiqueta: 'Esta semana' },
  { id: 'mes', etiqueta: 'Este mes' },
  { id: 'mes-anterior', etiqueta: 'Mes anterior' },
  { id: 'trimestre', etiqueta: 'Este trimestre' },
  { id: 'anio', etiqueta: 'Este año' },
];

const dos = (n: number) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' en hora local (nunca toISOString, que es UTC). */
export const fechaLocal = (d: Date) => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;

/** Rango del segmento (desde y hasta incluidos) a partir de hoy; 'todo' = sin rango. */
export function rangoSegmento(
  segmento: SegmentoFecha,
  hoy: Date,
): { desde: string; hasta: string } | null {
  const a = hoy.getFullYear();
  const m = hoy.getMonth();
  const dia = (y: number, mes: number, d: number) => fechaLocal(new Date(y, mes, d));
  switch (segmento) {
    case 'todo':
      return null;
    case 'hoy':
      return { desde: fechaLocal(hoy), hasta: fechaLocal(hoy) };
    case 'semana': {
      // Semana de lunes a domingo (Colombia).
      const desdeLunes = (hoy.getDay() + 6) % 7;
      const lunes = new Date(a, m, hoy.getDate() - desdeLunes);
      const domingo = new Date(a, m, hoy.getDate() - desdeLunes + 6);
      return { desde: fechaLocal(lunes), hasta: fechaLocal(domingo) };
    }
    case 'mes':
      return { desde: dia(a, m, 1), hasta: dia(a, m + 1, 0) };
    case 'mes-anterior':
      return { desde: dia(a, m - 1, 1), hasta: dia(a, m, 0) };
    case 'trimestre': {
      const inicio = m - (m % 3);
      return { desde: dia(a, inicio, 1), hasta: dia(a, inicio + 3, 0) };
    }
    case 'anio':
      return { desde: dia(a, 0, 1), hasta: dia(a, 11, 31) };
  }
}

/** Filtro de la columna de fecha para el segmento. */
export function filtroSegmento(segmento: SegmentoFecha, hoy: Date): FiltroColumna | null {
  const r = rangoSegmento(segmento, hoy);
  return r ? { tipo: 'fecha', desde: r.desde, hasta: r.hasta } : null;
}

/**
 * Segmento que coincide con el filtro de fecha actual; null si hay un rango que no es ninguno
 * (puesto a mano en la columna).
 */
export function segmentoActivo(filtro: FiltroColumna | undefined, hoy: Date): SegmentoFecha | null {
  if (!filtro) return 'todo';
  if (filtro.tipo !== 'fecha') return null;
  for (const { id } of SEGMENTOS_FECHA) {
    const r = rangoSegmento(id, hoy);
    if (r && r.desde === filtro.desde && r.hasta === filtro.hasta) return id;
  }
  return null;
}

/** Dos filtros iguales (las listas, sin importar el orden). */
export function mismoFiltro(a: FiltroColumna | undefined | null, b: FiltroColumna | undefined | null): boolean {
  if (!a || !b) return !a && !b;
  if (a.tipo === 'lista' && b.tipo === 'lista') {
    return a.valores.length === b.valores.length && a.valores.every((v) => b.valores.includes(v));
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/** La opción cuyos filtros coinciden con los actuales en todas las columnas que toca. */
export function opcionActiva(
  opciones: readonly OpcionRapida[],
  actuales: ReadonlyMap<string, FiltroColumna>,
): OpcionRapida | null {
  return (
    opciones.find((o) =>
      Object.entries(o.filtros).every(([campo, f]) => mismoFiltro(actuales.get(campo), f)),
    ) ?? null
  );
}
