import { Decimal } from '@erp/shared';

/**
 * Vocabulario único de horas extra y recargos de la nómina (docs/nomina-reglas-horas-extra.md §2).
 *
 * El liquidador guarda 7 categorías de horas, cada una con su valor (`<campo>` y `<campo>Total` en
 * `llx_nomina_liquidador`). Los nombres de campo son los del sistema viejo y no se cambian porque
 * los leen la base, `nomina2.js`, la PILA, la contabilidad y la nómina electrónica; acá se les da
 * un significado único:
 *
 * - **Recargo**: hora ORDINARIA (dentro de la jornada o del turno), que el salario ya paga; solo se
 *   paga el porcentaje adicional. Ej.: recargo nocturno.
 * - **Hora extra** (trabajo suplementario, art. 159 CST): hora por fuera de la jornada; se paga la
 *   hora completa más el porcentaje.
 * - **Dominical/festivo trabajado** (art. 179 CST): hora en domingo o festivo. Si ese día es parte de
 *   la jornada habitual del empleado, el salario ya paga la hora y solo se paga el recargo; si era su
 *   día de descanso, se paga la hora completa más el recargo (Concepto MinTrabajo 53407; decisión
 *   del 2026-10-28 en nomina2.js).
 */

export const CATEGORIAS = [
  'diurna',
  'extraNocturna',
  'nocturna',
  'dominical',
  'dominicalNocturna',
  'dominicalExtra',
  'dominicalExtraNocturna',
] as const;

/** Una de las 7 categorías; el nombre es el campo que ya usan el liquidador y la base. */
export type Categoria = (typeof CATEGORIAS)[number];

/** recargo = solo el %; extra = hora + %; dominical = solo % o hora + % según la jornada del día. */
export type Naturaleza = 'recargo' | 'extra' | 'dominical';

export interface DefinicionCategoria {
  etiqueta: string;
  naturaleza: Naturaleza;
  nocturna: boolean;
  dominical: boolean;
  /** Constante de Dolibarr con el porcentaje (Nómina → Configuración). */
  constante: string;
  /** Código de la nómina electrónica DIAN (Resolución 000013 de 2021). */
  codigoDian: string;
  /** Código que mostraba la liquidación de contrato (`_valorHorasExtrasLiquidacion`). */
  codigoLegado: string;
  /** Columnas de `llx_nomina_liquidador`: cantidad de horas y valor en pesos. */
  columnaHoras: string;
  columnaValor: string;
}

export const DEFINICIONES: Readonly<Record<Categoria, DefinicionCategoria>> = {
  diurna: {
    etiqueta: 'Hora extra diurna',
    naturaleza: 'extra',
    nocturna: false,
    dominical: false,
    constante: 'HEREGULAR',
    codigoDian: 'HED',
    codigoLegado: 'HED',
    columnaHoras: 'no_horas_extras_diurnas',
    columnaValor: 'horas_extras_diurnas',
  },
  extraNocturna: {
    etiqueta: 'Hora extra nocturna',
    naturaleza: 'extra',
    nocturna: true,
    dominical: false,
    constante: 'HENEXOCTURNA',
    codigoDian: 'HEN',
    codigoLegado: 'HEN',
    columnaHoras: 'no_horas_extras_nocturnas',
    columnaValor: 'horas_extras_nocturnas',
  },
  nocturna: {
    etiqueta: 'Recargo nocturno',
    naturaleza: 'recargo',
    nocturna: true,
    dominical: false,
    constante: 'HENOCTURNA',
    codigoDian: 'HRN',
    codigoLegado: 'HRN',
    columnaHoras: 'no_horas_nocturnas',
    columnaValor: 'horas_nocturnas',
  },
  dominical: {
    etiqueta: 'Dominical / festivo diurno',
    naturaleza: 'dominical',
    nocturna: false,
    dominical: true,
    constante: 'HEDFREGULAR',
    codigoDian: 'HRDDF',
    codigoLegado: 'HEDD',
    columnaHoras: 'no_horas_festivas',
    columnaValor: 'horas_festivas',
  },
  dominicalNocturna: {
    etiqueta: 'Dominical / festivo nocturno',
    naturaleza: 'dominical',
    nocturna: true,
    dominical: true,
    constante: 'HEDFNOCTURNA',
    codigoDian: 'HRNDF',
    codigoLegado: 'HEDN',
    columnaHoras: 'no_horas_festivas_nocturnas',
    columnaValor: 'horas_festivas_nocturnas',
  },
  dominicalExtra: {
    etiqueta: 'Hora extra dominical / festiva diurna',
    naturaleza: 'extra',
    nocturna: false,
    dominical: true,
    constante: 'HEDFEXREGULAR',
    codigoDian: 'HEDDF',
    codigoLegado: 'HEDDF',
    columnaHoras: 'no_horas_extras_festivas',
    columnaValor: 'horas_extras_festivas',
  },
  dominicalExtraNocturna: {
    etiqueta: 'Hora extra dominical / festiva nocturna',
    naturaleza: 'extra',
    nocturna: true,
    dominical: true,
    constante: 'HEDFEXNOCTURNA',
    codigoDian: 'HENDF',
    codigoLegado: 'HENDF',
    columnaHoras: 'no_horas_extras_festivas_nocturnas',
    columnaValor: 'horas_extras_festivas_nocturnas',
  },
};

/** Categorías de trabajo suplementario: las que cuentan para el tope de 2 h/día y 12 h/semana. */
export const CATEGORIAS_EXTRA: readonly Categoria[] = CATEGORIAS.filter(
  (c) => DEFINICIONES[c].naturaleza === 'extra',
);

/**
 * Cómo se trabajó una hora, antes de saber en qué categoría cae:
 * - `ordinaria`: dentro de la jornada o del turno (la paga el salario).
 * - `suplementaria`: por fuera de la jornada (hora extra).
 * - `descanso`: en un día de descanso obligatorio (domingo, festivo o el pactado) hasta la jornada
 *   diaria: dominical con hora completa + recargo.
 */
export type ModoHora = 'ordinaria' | 'suplementaria' | 'descanso';

/** Categoría según el modo, si es de noche y si el día es dominical/festivo; null = no se paga aparte. */
export function categoriaDe(
  modo: ModoHora,
  nocturna: boolean,
  dominical: boolean,
): Categoria | null {
  if (modo === 'suplementaria') {
    if (dominical) return nocturna ? 'dominicalExtraNocturna' : 'dominicalExtra';
    return nocturna ? 'extraNocturna' : 'diurna';
  }
  if (dominical) return nocturna ? 'dominicalNocturna' : 'dominical';
  // Un descanso que no es domingo ni festivo solo llega acá con modo 'descanso' si es el día
  // pactado: el clasificador lo marca dominical. Una hora ordinaria de día no se paga aparte.
  return nocturna ? 'nocturna' : null;
}

export type HorasPorCategoria = Record<Categoria, Decimal>;

export function horasVacias(): HorasPorCategoria {
  return Object.fromEntries(CATEGORIAS.map((c) => [c, Decimal.CERO])) as HorasPorCategoria;
}
