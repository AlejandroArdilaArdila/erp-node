import { IntlBase, loadCldr } from '@syncfusion/ej2-base';

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];
const MESES_CORTOS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sept',
  'oct',
  'nov',
  'dic',
];
const DIAS = {
  sun: 'domingo',
  mon: 'lunes',
  tue: 'martes',
  wed: 'miércoles',
  thu: 'jueves',
  fri: 'viernes',
  sat: 'sábado',
};
const DIAS_CORTOS = {
  sun: 'dom',
  mon: 'lun',
  tue: 'mar',
  wed: 'mié',
  thu: 'jue',
  fri: 'vie',
  sat: 'sáb',
};
const DIAS_MINIMOS = {
  sun: 'DO',
  mon: 'LU',
  tue: 'MA',
  wed: 'MI',
  thu: 'JU',
  fri: 'VI',
  sat: 'SA',
};
const DIAS_LETRA = { sun: 'D', mon: 'L', tue: 'M', wed: 'X', thu: 'J', fri: 'V', sat: 'S' };

type Objeto = Record<string, unknown>;
const porNumero = (l: string[]) => Object.fromEntries(l.map((v, i) => [String(i + 1), v]));
const mayuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

let cargado = false;

/**
 * Datos regionales de Syncfusion en español de Colombia (meses, días, formatos de fecha y
 * separadores de números: 1.234,56). Syncfusion los toma de CLDR, que la aplicación no trae
 * completo (pesa cientos de MB): se parte de su objeto por defecto (inglés), con la MISMA
 * estructura, y se traducen los nombres y formatos. Lo usa `locale="es"` de grillas y calendarios.
 */
export function cargarCldrEspanol(): void {
  if (cargado) return;
  cargado = true;
  const base = structuredClone(
    (IntlBase as unknown as { defaultObject: Objeto }).defaultObject,
  ) as {
    dates: { calendars: { gregorian: Objeto } };
    numbers: Objeto;
  };
  const g = base.dates.calendars.gregorian;
  const meses = {
    abbreviated: porNumero(MESES_CORTOS),
    narrow: porNumero(MESES.map((m) => m.charAt(0).toUpperCase())),
    wide: porNumero(MESES),
  };
  // En el encabezado del calendario se ven con mayúscula ("Diciembre 2026").
  g['months'] = {
    format: meses,
    'stand-alone': { ...meses, wide: porNumero(MESES.map(mayuscula)) },
  };
  const dias = { abbreviated: DIAS_CORTOS, narrow: DIAS_LETRA, short: DIAS_MINIMOS, wide: DIAS };
  g['days'] = { format: dias, 'stand-alone': dias };
  g['dayPeriods'] = {
    format: {
      // AM / PM, como Dolibarr en es_CO ("02/12/2026 07:27 PM").
      abbreviated: { am: 'AM', pm: 'PM' },
      narrow: { am: 'AM', pm: 'PM' },
      wide: { am: 'AM', pm: 'PM' },
    },
  };
  g['dateFormats'] = {
    full: "EEEE, d 'de' MMMM 'de' y",
    long: "d 'de' MMMM 'de' y",
    medium: 'd MMM y',
    short: 'd/MM/yy',
  };
  const fechaHora = g['dateTimeFormats'] as { availableFormats: Record<string, string> } & Objeto;
  Object.assign(fechaHora.availableFormats, {
    Md: 'd/M',
    MEd: 'E, d/M',
    MMMd: 'd MMM',
    MMMEd: 'E, d MMM',
    MMMMd: "d 'de' MMMM",
    yM: 'M/y',
    yMd: 'd/M/y',
    yMEd: 'EEE, d/M/y',
    yMMM: 'MMM y',
    yMMMd: 'd MMM y',
    yMMMEd: 'EEE, d MMM y',
    yMMMM: "MMMM 'de' y",
  });
  Object.assign(base.numbers['symbols-numberSystem-latn'] as Objeto, { decimal: ',', group: '.' });
  base.numbers['currencyFormats-numberSystem-latn'] = {
    standard: '¤ #,##0.00',
    accounting: '¤ #,##0.00',
  };
  base.numbers['currencies'] = {
    COP: { displayName: 'peso colombiano', symbol: '$', 'symbol-alt-narrow': '$' },
  };
  loadCldr({
    main: { es: base },
    supplemental: { numberingSystems: { latn: { _digits: '0123456789', _type: 'numeric' } } },
  });
}
