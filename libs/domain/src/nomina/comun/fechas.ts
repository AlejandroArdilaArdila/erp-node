/**
 * Fechas de nómina como texto AAAA-MM-DD. Las cuentas van en UTC sobre la fecha sola, así no
 * dependen de la zona horaria del proceso. Es la base común de jornada, turnos, novedades y
 * liquidación (antes cada bloque tenía su copia).
 */

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const DIA_MS = 86_400_000;

const dos = (n: number) => String(n).padStart(2, '0');

/** ¿Es una fecha AAAA-MM-DD que existe? (2026-02-30 no). */
export function esFecha(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const m = ISO.exec(v);
  if (!m) return false;
  const [a, me, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(a, me - 1, d));
  return f.getUTCFullYear() === a && f.getUTCMonth() === me - 1 && f.getUTCDate() === d;
}

/** La fecha AAAA-MM-DD si es válida (sin espacios alrededor); si no, null. */
export function fechaIso(v: unknown): string | null {
  const s = typeof v === 'string' ? v.trim() : '';
  return esFecha(s) ? s : null;
}

/**
 * Fecha de la pantalla a AAAA-MM-DD: acepta AAAA-MM-DD (también con hora) y DD/MM/AAAA (como el
 * `strtotime(str_replace('/', '-', …))` del PHP). null si no es una fecha.
 */
export function normalizarFecha(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, 10);
  if (esFecha(s)) return s;
  return fechaPeriodoIso(v);
}

/** Último día del mes (28 a 31). */
export const ultimoDiaMes = (anio: number, mes: number): number =>
  new Date(Date.UTC(anio, mes, 0)).getUTCDate();

/**
 * Fecha del liquidador dd/mm/aaaa a AAAA-MM-DD (empleados::fechaPeriodoIso). Con
 * `corregirFebrero`, el 30 de febrero (mes comercial de 30 días de la pantalla) pasa al último día
 * de febrero, como hacía totalPayroll. null si no es una fecha.
 */
export function fechaPeriodo(v: unknown, corregirFebrero = false): string | null {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const m = DMY.exec(String(v).trim());
  if (!m) return null;
  const [dia, me, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = corregirFebrero && me === 2 && dia === 30 ? ultimoDiaMes(a, 2) : dia;
  const iso = `${m[3]}-${dos(me)}-${dos(d)}`;
  return esFecha(iso) ? iso : null;
}

/** dd/mm/aaaa a AAAA-MM-DD, sin ajustar febrero (empleados::fechaPeriodoIso). */
export const fechaPeriodoIso = (v: unknown): string | null => fechaPeriodo(v, false);

/**
 * _periodoVigenciaRequest: [inicio, fin] desde inicioPeriodo / finPeriodo (dd/mm/aaaa) de la
 * nómina abierta. Si falta uno se usa el otro; sin ninguno, null.
 */
export function periodoDeNomina(datos: {
  inicioPeriodo?: unknown;
  finPeriodo?: unknown;
}): [string, string] | null {
  const inicio = fechaPeriodoIso(datos.inicioPeriodo);
  const fin = fechaPeriodoIso(datos.finPeriodo);
  if (!inicio && !fin) return null;
  return [(inicio ?? fin) as string, (fin ?? inicio) as string];
}

/** Liquidador::rangoVigencia: el período, ordenado; sin período, el día de hoy. */
export function rangoVigencia(periodo: [string, string] | null, hoy: string): [string, string] {
  if (!periodo) return [hoy, hoy];
  const [a, b] = periodo;
  return a <= b ? [a, b] : [b, a];
}

const ms = (f: string) =>
  Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, Number(f.slice(8, 10)));
const iso = (n: number) => new Date(n).toISOString().slice(0, 10);

/** La fecha más (o menos) n días. */
export const masDias = (f: string, n: number): string => iso(ms(f) + n * DIA_MS);

/** Días de diferencia (fin − inicio). */
export const diasEntre = (inicio: string, fin: string): number =>
  Math.round((ms(fin) - ms(inicio)) / DIA_MS);

/** Las fechas de inicio a fin, ambas incluidas (vacío si inicio > fin). */
export function fechasEntre(inicio: string, fin: string): string[] {
  const out: string[] = [];
  for (let f = inicio; f <= fin; f = masDias(f, 1)) out.push(f);
  return out;
}

/** Día de la semana: 0 domingo … 6 sábado (date('w') de PHP). */
export const diaSemana = (f: string): number => new Date(ms(f)).getUTCDay();

/** Día ISO: 1 lunes … 7 domingo (date('N') de PHP). */
export const diaIso = (f: string): number => diaSemana(f) || 7;

/** Lunes de la semana de la fecha. */
export const lunesDe = (f: string): string => masDias(f, 1 - diaIso(f));

/** dd/mm de una fecha. */
export const ddmm = (f: string): string => `${f.slice(8, 10)}/${f.slice(5, 7)}`;

/** La mayor y la menor de dos fechas AAAA-MM-DD. */
export const fechaMayor = (a: string, b: string): string => (a > b ? a : b);
export const fechaMenor = (a: string, b: string): string => (a < b ? a : b);

/** Años que toca un rango de fechas. */
export function aniosEntre(inicio: string, fin: string): number[] {
  const out: number[] = [];
  for (let a = Number(inicio.slice(0, 4)); a <= Number(fin.slice(0, 4)); a++) out.push(a);
  return out;
}
