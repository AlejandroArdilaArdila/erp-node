import { formatearFecha, formatearFechaHora, inicioDelDia, sumarDias } from '@erp/shared';

/**
 * Periodos del tablero de inicio, siempre en hora LOCAL (TZ del proceso). Un rango es semiabierto
 * `[desde, hasta)` para filtrar con `col >= desde AND col < hasta` (usa índice, sin `DATE(col)`).
 */
export const PERIODOS = ['hoy', 'semana', 'mes', 'anio', '12m'] as const;
export type Periodo = (typeof PERIODOS)[number];

export interface Rango {
  /** 'YYYY-MM-DD HH:mm:ss' local, incluido. */
  desde: string;
  /** 'YYYY-MM-DD HH:mm:ss' local, excluido. */
  hasta: string;
}

const rango = (desde: Date, hasta: Date): Rango => ({
  desde: formatearFechaHora(desde),
  hasta: formatearFechaHora(hasta),
});

/** Último día del mes (1-12) de un año. */
const diasDelMes = (anio: number, mes0: number) => new Date(anio, mes0 + 1, 0).getDate();

/**
 * Rango de un periodo "a la fecha" que termina mañana a las 00:00 (incluye todo hoy):
 * hoy; semana desde el lunes; mes desde el día 1; año desde el 1 de enero; 12m = los últimos 12
 * meses completos más el actual.
 */
export function rangoPeriodo(periodo: Periodo, ahora: Date): Rango {
  const hoy = inicioDelDia(ahora);
  const manana = sumarDias(hoy, 1);
  switch (periodo) {
    case 'hoy':
      return rango(hoy, manana);
    case 'semana': {
      const diasDesdeLunes = (hoy.getDay() + 6) % 7;
      return rango(sumarDias(hoy, -diasDesdeLunes), manana);
    }
    case 'mes':
      return rango(new Date(hoy.getFullYear(), hoy.getMonth(), 1), manana);
    case 'anio':
      return rango(new Date(hoy.getFullYear(), 0, 1), manana);
    case '12m':
      return rango(new Date(hoy.getFullYear(), hoy.getMonth() - 11, 1), manana);
  }
}

/**
 * El mismo tramo del periodo anterior, para comparar "a la misma altura":
 * hoy → el mismo día de la semana pasada; semana → la semana pasada hasta el mismo día;
 * mes → el mes anterior hasta el mismo día (si el mes anterior es más corto, hasta su último día);
 * año → el año anterior hasta la misma fecha; 12m → los 12 meses anteriores.
 */
export function rangoAnterior(periodo: Periodo, ahora: Date): Rango {
  const hoy = inicioDelDia(ahora);
  const actual = rangoPeriodo(periodo, ahora);
  switch (periodo) {
    case 'hoy':
    case 'semana': {
      const desde = sumarDias(new Date(actual.desde.replace(' ', 'T')), -7);
      return rango(desde, sumarDias(hoy, -6));
    }
    case 'mes': {
      const anio = hoy.getMonth() === 0 ? hoy.getFullYear() - 1 : hoy.getFullYear();
      const mes0 = (hoy.getMonth() + 11) % 12;
      const dia = Math.min(hoy.getDate(), diasDelMes(anio, mes0));
      return rango(new Date(anio, mes0, 1), new Date(anio, mes0, dia + 1));
    }
    case 'anio': {
      const anio = hoy.getFullYear() - 1;
      const dia = Math.min(hoy.getDate(), diasDelMes(anio, hoy.getMonth()));
      return rango(new Date(anio, 0, 1), new Date(anio, hoy.getMonth(), dia + 1));
    }
    case '12m':
      return rango(
        new Date(hoy.getFullYear(), hoy.getMonth() - 23, 1),
        new Date(hoy.getFullYear(), hoy.getMonth() - 11, 1),
      );
  }
}

/** 'YYYY-MM' de los 12 meses que terminan en el mes actual, del más viejo al más nuevo. */
export function ultimosDoceMeses(ahora: Date): string[] {
  return Array.from({ length: 12 }, (_, i) =>
    formatearFecha(new Date(ahora.getFullYear(), ahora.getMonth() - 11 + i, 1)).slice(0, 7),
  );
}

/**
 * Variación porcentual (1 decimal) de `actual` frente a `anterior`; null si no hay base para
 * comparar (anterior 0). Los montos llegan como texto decimal exacto; el porcentaje es solo para
 * mostrar.
 */
export function variacion(actual: string, anterior: string): number | null {
  const a = Number(actual);
  const b = Number(anterior);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b === 0) return null;
  return Math.round(((a - b) / Math.abs(b)) * 1000) / 10;
}
