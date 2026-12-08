import { Decimal } from '@erp/shared';
import { CATEGORIAS, type Categoria, DEFINICIONES } from './tipos.js';

/**
 * Valores legales que cambian con la fecha (docs/nomina-reglas-horas-extra.md §4): porcentajes de
 * recargo, ventana nocturna, jornada máxima semanal (y con ella las horas del mes que dividen el
 * salario) y topes de horas extra. La configuración del tenant (Nómina → Configuración) gana
 * siempre que esté puesta; cuando no coincide con la ley de esa fecha se devuelve una advertencia
 * para que nómina la actualice (en Dolibarr son constantes fijas que nadie cambia el 1 de julio).
 */

const d = (v: string) => Decimal.desdeTexto(v);

/** Fechas AAAA-MM-DD: se comparan como texto. */
type Fecha = string;

interface Tramo<T> {
  desde: Fecha;
  valor: T;
}

const vigente = <T>(tabla: readonly Tramo<T>[], fecha: Fecha): T => {
  let v = tabla[0].valor;
  for (const t of tabla) if (fecha >= t.desde) v = t.valor;
  return v;
};

/**
 * Recargo dominical y festivo (art. 179 CST): 75 % (Ley 789 de 2002), y por la Ley 2466 de 2025
 * 80 % desde el 1/07/2025, 90 % desde el 1/07/2026 y 100 % desde el 1/07/2027.
 */
export const RECARGO_DOMINICAL: readonly Tramo<string>[] = [
  { desde: '0000-01-01', valor: '75' },
  { desde: '2025-07-01', valor: '80' },
  { desde: '2026-07-01', valor: '90' },
  { desde: '2027-07-01', valor: '100' },
];

/** Recargos que no cambian con la fecha (arts. 168 y 179 CST; se acumulan, art. 24 Ley 50/1990). */
const EXTRA_DIURNA = '25';
const EXTRA_NOCTURNA = '75';
const NOCTURNO = '35';

/** Porcentajes legales de cada categoría en una fecha. */
export function porcentajesLegales(fecha: Fecha): Record<Categoria, Decimal> {
  const dom = d(vigente(RECARGO_DOMINICAL, fecha));
  return {
    diurna: d(EXTRA_DIURNA),
    extraNocturna: d(EXTRA_NOCTURNA),
    nocturna: d(NOCTURNO),
    dominical: dom,
    dominicalNocturna: dom.sumar(d(NOCTURNO)),
    dominicalExtra: dom.sumar(d(EXTRA_DIURNA)),
    dominicalExtraNocturna: dom.sumar(d(EXTRA_NOCTURNA)),
  };
}

/**
 * Ventana nocturna (art. 160 CST): de 21:00 a 06:00, y de 19:00 a 06:00 desde el 25/12/2025 (Ley
 * 2466 de 2025, art. 10, seis meses después de su promulgación).
 */
export const INICIO_NOCHE: readonly Tramo<string>[] = [
  { desde: '0000-01-01', valor: '21:00' },
  { desde: '2025-12-25', valor: '19:00' },
];
export const FIN_NOCHE = '06:00';

/**
 * Jornada máxima semanal (Ley 2101 de 2021): 48 h, 47 h desde el 15/07/2023, 46 h desde el
 * 15/07/2024, 44 h desde el 15/07/2025 y 42 h desde el 15/07/2026.
 */
export const JORNADA_SEMANAL: readonly Tramo<number>[] = [
  { desde: '0000-01-01', valor: 48 },
  { desde: '2023-07-15', valor: 47 },
  { desde: '2024-07-15', valor: 46 },
  { desde: '2025-07-15', valor: 44 },
  { desde: '2026-07-15', valor: 42 },
];

export const jornadaSemanalLegal = (fecha: Fecha): number => vigente(JORNADA_SEMANAL, fecha);

/**
 * Horas del mes que dividen el salario para el valor de la hora: jornada semanal × 30 / 6 (48 h →
 * 240, 42 h → 210), el criterio de MinTrabajo que ya seguía `HORAS_MES` (210 en mercaboy).
 */
export const horasMesLegales = (fecha: Fecha): number => jornadaSemanalLegal(fecha) * 5;

/** Topes de trabajo suplementario (art. 22 Ley 50 de 1990): 2 h por día y 12 h por semana. */
export const TOPE_EXTRA_DIARIO = 2;
export const TOPE_EXTRA_SEMANAL = 12;

/** Lo que el tenant tiene en Nómina → Configuración (constantes de Dolibarr); vacío = no puesto. */
export interface ConfiguracionRecargos {
  /** Porcentaje por categoría (HEREGULAR, HENOCTURNA, …). */
  porcentajes?: Partial<Record<Categoria, Decimal>>;
  /** HORA_NOCTURNA_INICIO / HORA_NOCTURNA_FIN (hora entera). */
  horaNocturnaInicio?: number | null;
  horaNocturnaFin?: number | null;
  /** HORAS_MES. */
  horasMes?: number | null;
  /** JORNADA_MAXIMA_SEMANAL. */
  jornadaMaximaSemanal?: number | null;
  /** HORAS_EXTRA_MAX_DIARIA / HORAS_EXTRA_MAX_SEMANAL. */
  topeExtraDiario?: number | null;
  topeExtraSemanal?: number | null;
}

export interface VentanaNocturna {
  /** HH:MM */
  inicio: string;
  /** HH:MM */
  fin: string;
}

/** Valores que rigen en una fecha, con la advertencia de cada uno que la configuración desvía de la ley. */
export interface NormasDia {
  porcentajes: Record<Categoria, Decimal>;
  noche: VentanaNocturna;
  horasMes: number;
  jornadaSemanal: number;
  topeExtraDiario: number;
  topeExtraSemanal: number;
  advertencias: string[];
}

const puesto = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v) && v > 0;
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** Normas de una fecha: la configuración gana si está puesta; la ley llena lo que falte. */
export function normasEn(fecha: Fecha, config: ConfiguracionRecargos = {}): NormasDia {
  const advertencias: string[] = [];
  const legales = porcentajesLegales(fecha);
  const porcentajes = { ...legales };
  for (const c of CATEGORIAS) {
    const v = config.porcentajes?.[c];
    if (v === undefined) continue;
    porcentajes[c] = v;
    if (v.toString() !== legales[c].toString()) {
      advertencias.push(
        `${DEFINICIONES[c].etiqueta}: la configuración (${DEFINICIONES[c].constante}) dice ${v.toString()} % y la ley el ${fecha} dice ${legales[c].toString()} %.`,
      );
    }
  }

  const inicioLegal = vigente(INICIO_NOCHE, fecha);
  const noche: VentanaNocturna = {
    inicio: puesto(config.horaNocturnaInicio) ? hh(config.horaNocturnaInicio) : inicioLegal,
    fin: puesto(config.horaNocturnaFin) ? hh(config.horaNocturnaFin) : FIN_NOCHE,
  };
  if (noche.inicio !== inicioLegal || noche.fin !== FIN_NOCHE) {
    advertencias.push(
      `Jornada nocturna: la configuración dice ${noche.inicio}–${noche.fin} y la ley el ${fecha} dice ${inicioLegal}–${FIN_NOCHE}.`,
    );
  }

  const jornadaLegal = jornadaSemanalLegal(fecha);
  const jornadaSemanal = puesto(config.jornadaMaximaSemanal)
    ? config.jornadaMaximaSemanal
    : jornadaLegal;
  if (jornadaSemanal !== jornadaLegal) {
    advertencias.push(
      `Jornada máxima semanal: la configuración dice ${jornadaSemanal} h y la ley el ${fecha} dice ${jornadaLegal} h.`,
    );
  }
  const horasMesLegal = horasMesLegales(fecha);
  const horasMes = puesto(config.horasMes) ? config.horasMes : horasMesLegal;
  if (horasMes !== horasMesLegal) {
    advertencias.push(
      `Horas del mes para el valor hora: la configuración dice ${horasMes} y la ley el ${fecha} dice ${horasMesLegal}.`,
    );
  }

  return {
    porcentajes,
    noche,
    horasMes,
    jornadaSemanal,
    topeExtraDiario: puesto(config.topeExtraDiario) ? config.topeExtraDiario : TOPE_EXTRA_DIARIO,
    topeExtraSemanal: puesto(config.topeExtraSemanal)
      ? config.topeExtraSemanal
      : TOPE_EXTRA_SEMANAL,
    advertencias,
  };
}
