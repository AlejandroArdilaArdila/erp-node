import { diaSemana, lunesDe, masDias, ultimoDiaMes } from './fechas.js';

/**
 * Calendario laboral de nómina: festivos colombianos (llx_festivos_anios) y períodos según
 * TIPO_NOMINA (nomina_turnos.class.php). Base común de turnos, novedades y liquidación.
 */

export type TipoDia = 'normal' | 'domingo' | 'festivo' | 'domingo_festivo';

/** Festivos colombianos (llx_festivos_anios: un JSON fecha → nombre por año). */
export class Festivos {
  constructor(private readonly porFecha: ReadonlyMap<string, string> = new Map()) {}

  /** Une los JSON de llx_festivos_anios.days (los que no son un objeto no aportan nada). */
  static desdeJson(jsons: ReadonlyArray<unknown>): Festivos {
    const m = new Map<string, string>();
    for (const j of jsons) {
      let v: unknown = j;
      if (typeof j === 'string' || Buffer.isBuffer(j)) {
        try {
          v = JSON.parse(String(j));
        } catch {
          continue;
        }
      }
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      for (const [f, nombre] of Object.entries(v as Record<string, unknown>)) {
        // isset() de PHP: un festivo con valor null no cuenta
        if (nombre !== null && nombre !== undefined)
          m.set(f, typeof nombre === 'string' ? nombre : JSON.stringify(nombre));
      }
    }
    return new Festivos(m);
  }

  esFestivo(f: string): boolean {
    return this.porFecha.has(f);
  }

  nombre(f: string): string | null {
    return this.porFecha.get(f) ?? null;
  }

  /** Domingo o festivo (esFestivoODomingo). */
  esFestivoODomingo(f: string): boolean {
    return diaSemana(f) === 0 || this.esFestivo(f);
  }

  tipoDia(f: string): TipoDia {
    const domingo = diaSemana(f) === 0;
    const festivo = this.esFestivo(f);
    if (domingo && festivo) return 'domingo_festivo';
    if (domingo) return 'domingo';
    return festivo ? 'festivo' : 'normal';
  }

  /** Los festivos de un año: { 'AAAA-MM-DD': nombre } (YearHolidays). */
  delAnio(anio: number): Record<string, string> {
    const out: Record<string, string> = {};
    const prefijo = `${String(anio).padStart(4, '0')}-`;
    for (const [f, n] of this.porFecha) if (f.startsWith(prefijo)) out[f] = n;
    return out;
  }
}

export interface Rango {
  inicio: string;
  fin: string;
}

export interface Semana extends Rango {
  numero: number;
}

const dos = (n: number) => String(n).padStart(2, '0');

/**
 * Semanas de lunes a domingo que tocan el mes, numeradas desde 1 (getSemanasDelMes). La primera
 * puede empezar en el mes anterior.
 */
export function semanasDelMes(anio: number, mes: number): Semana[] {
  const primero = `${anio}-${dos(mes)}-01`;
  const ultimo = `${anio}-${dos(mes)}-${dos(ultimoDiaMes(anio, mes))}`;
  const out: Semana[] = [];
  for (let c = lunesDe(primero), n = 1; c <= ultimo; c = masDias(c, 7), n++) {
    out.push({ numero: n, inicio: c, fin: masDias(c, 6) });
  }
  return out;
}

/** TIPO_NOMINA (1 semanal, 2 quincenal, 3 mensual); mensual si no está configurado (getTipoNomina). */
export function tipoNomina(valor: string | undefined | null): number {
  const m = /^\s*[+-]?\d+/.exec(valor ?? '');
  return (m ? Number(m[0]) : 0) || 3;
}

/**
 * Rango real del período según TIPO_NOMINA (getPeriodo): la semana `sub` (o la última si no
 * existe), la quincena `sub` (1, o la segunda con cualquier otro valor) o el mes completo.
 */
export function periodo(tipo: number, anio: number, mes: number, sub: number | null): Rango {
  if (tipo === 1) {
    const semanas = semanasDelMes(anio, mes);
    const s = (sub !== null ? semanas[sub - 1] : undefined) ?? semanas[semanas.length - 1];
    return { inicio: s.inicio, fin: s.fin };
  }
  const base = `${anio}-${dos(mes)}`;
  if (tipo === 2) {
    if ((sub || 1) === 1) return { inicio: `${base}-01`, fin: `${base}-15` };
    return { inicio: `${base}-16`, fin: `${base}-${dos(ultimoDiaMes(anio, mes))}` };
  }
  return { inicio: `${base}-01`, fin: `${base}-${dos(ultimoDiaMes(anio, mes))}` };
}

/** Período en el que cae `hoy` (getPeriodoActual). */
export function periodoActual(
  tipo: number,
  hoy: string,
): Rango & { anio: number; mes: number; subperiodo: number | null } {
  const anio = Number(hoy.slice(0, 4));
  const mes = Number(hoy.slice(5, 7));
  let sub: number | null = null;
  if (tipo === 2) sub = Number(hoy.slice(8, 10)) <= 15 ? 1 : 2;
  else if (tipo === 1) {
    sub = semanasDelMes(anio, mes).find((s) => hoy >= s.inicio && hoy <= s.fin)?.numero ?? 1;
  }
  return { anio, mes, subperiodo: sub, ...periodo(tipo, anio, mes, sub) };
}
