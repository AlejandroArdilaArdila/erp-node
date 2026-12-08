/**
 * Días de las prestaciones sociales en año comercial de 360 días (meses de 30), y los días que no
 * cuentan (inasistencias no remuneradas, suspensiones y licencias no remuneradas, CST art. 51 y 53).
 * docs/nomina-reglas-prestaciones.md §2.
 */

const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Partes de una fecha AAAA-MM-DD; error si no lo es. */
function partes(fecha: string): { a: number; m: number; d: number } {
  const x = FECHA.exec(fecha);
  if (!x) throw new Error(`Fecha inválida: "${fecha}" (se espera AAAA-MM-DD)`);
  return { a: Number(x[1]), m: Number(x[2]), d: Number(x[3]) };
}

/** Último día del mes (28, 29, 30 o 31). */
export function ultimoDiaMes(anio: number, mes: number): number {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

/** true si el año es bisiesto. */
export function esBisiesto(anio: number): boolean {
  return (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
}

/**
 * Días entre dos fechas, ambas incluidas, en año comercial de 360 días (`diff360` de las primas y
 * `diffDates` del liquidador, que el PHP tenía en tres copias con resultados distintos):
 *
 * - El día 31 cuenta como 30 (al inicio y al final).
 * - El último día de febrero, cuando es la fecha FINAL, cuenta como 30: un febrero completo vale
 *   30 días, igual que en la nómina (que liquida cada mes como de 30). Corrige Dolibarr: las tres
 *   copias daban 28 (o 29) días por un febrero completo; la nómina pagaba 30.
 * - Si `hasta` es anterior a `desde`, 0.
 *
 * Ej.: 2026-01-01 → 2026-06-30 = 180; 2026-02-01 → 2026-02-28 = 30; 2026-01-15 → 2026-01-31 = 16.
 */
export function dias360(desde: string, hasta: string): number {
  if (hasta < desde) return 0;
  const i = partes(desde);
  const f = partes(hasta);
  const di = Math.min(i.d, 30);
  let df = Math.min(f.d, 30);
  if (f.m === 2 && f.d === ultimoDiaMes(f.a, 2)) df = 30;
  return Math.max(0, (f.a - i.a) * 360 + (f.m - i.m) * 30 + (df - di) + 1);
}

/** Días calendario entre dos fechas, ambas incluidas (`DATEDIFF + 1`); 0 si `hasta` < `desde`. */
export function diasCalendario(desde: string, hasta: string): number {
  if (hasta < desde) return 0;
  const i = partes(desde);
  const f = partes(hasta);
  const ms = Date.UTC(f.a, f.m - 1, f.d) - Date.UTC(i.a, i.m - 1, i.d);
  return Math.round(ms / 86_400_000) + 1;
}

/** La fecha mayor de las dos. */
export function fechaMayor(a: string, b: string): string {
  return a > b ? a : b;
}

/** La fecha menor de las dos. */
export function fechaMenor(a: string, b: string): string {
  return a < b ? a : b;
}

/** Tipo de novedad que descuenta días de prestaciones. */
export type TipoNoComputable =
  'inasistencia_no_remunerada' | 'suspension' | 'licencia_no_remunerada';

/** Una novedad con sus fechas (ambas incluidas). */
export interface NovedadNoComputable {
  tipo: TipoNoComputable;
  desde: string;
  hasta: string;
}

/** Días no computables dentro de un rango, por tipo y en total. */
export interface DiasNoComputables {
  total: number;
  porTipo: Record<TipoNoComputable, number>;
}

/**
 * Días de las novedades que NO cuentan para prima, cesantías ni vacaciones, recortados al rango
 * `[desde, hasta]` y contados en días calendario, como el PHP de primas (`DATEDIFF + 1` sobre la
 * intersección). Las novedades que se cruzan entre sí cuentan una sola vez.
 *
 * Corrige Dolibarr: las cesantías (`getActualYearWorkDaysForLayoff`) sumaban `inasistencias.dias`
 * completos sin recortar al período, solo las que empezaban DESPUÉS del inicio (`>`), y no
 * restaban las licencias no remuneradas; las primas sí. Ahora todas usan esta misma regla.
 */
export function diasNoComputables(
  novedades: readonly NovedadNoComputable[],
  desde: string,
  hasta: string,
): DiasNoComputables {
  const porTipo: Record<TipoNoComputable, number> = {
    inasistencia_no_remunerada: 0,
    suspension: 0,
    licencia_no_remunerada: 0,
  };
  const contados = new Set<string>();
  const orden = [...novedades].sort((a, b) => (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : 0));
  for (const n of orden) {
    const ini = fechaMayor(n.desde, desde);
    const fin = fechaMenor(n.hasta, hasta);
    if (fin < ini) continue;
    const p = partes(ini);
    const total = diasCalendario(ini, fin);
    for (let k = 0; k < total; k++) {
      const dia = new Date(Date.UTC(p.a, p.m - 1, p.d + k)).toISOString().slice(0, 10);
      if (contados.has(dia)) continue;
      contados.add(dia);
      porTipo[n.tipo] += 1;
    }
  }
  return { total: contados.size, porTipo };
}

/** Semestre de la prima: 1 = enero a junio, 2 = julio a diciembre. */
export type Semestre = 1 | 2;

/** Inicio y fin del semestre de la prima. */
export function rangoSemestre(anio: number, semestre: Semestre): { desde: string; hasta: string } {
  return semestre === 1
    ? { desde: `${anio}-01-01`, hasta: `${anio}-06-30` }
    : { desde: `${anio}-07-01`, hasta: `${anio}-12-31` };
}

/** Semestre en que cae una fecha. */
export function semestreDe(fecha: string): Semestre {
  return partes(fecha).m <= 6 ? 1 : 2;
}

/**
 * Días computables de un rango para una prestación: días 360 desde el mayor entre el ingreso y el
 * inicio del rango hasta el corte, menos los días no computables de ese tramo. Nunca negativo.
 */
export function diasComputables(entrada: {
  ingreso: string;
  desde: string;
  corte: string;
  novedades?: readonly NovedadNoComputable[];
}): { inicio: string; dias360: number; noComputables: DiasNoComputables; dias: number } {
  const inicio = fechaMayor(entrada.ingreso, entrada.desde);
  const brutos = dias360(inicio, entrada.corte);
  const noComputables = diasNoComputables(entrada.novedades ?? [], inicio, entrada.corte);
  return {
    inicio,
    dias360: brutos,
    noComputables,
    dias: Math.max(0, brutos - noComputables.total),
  };
}
