import { Decimal } from '@erp/shared';

/**
 * Aritmética del liquidador de Dolibarr (`custom/nomina/js/nomina2.js`) con `Decimal`: las mismas
 * conversiones y redondeos que el JavaScript, para que el cálculo en el servidor dé lo mismo.
 */

export type ValorJs = Decimal | number | string | null | undefined | boolean;

const NUMERO = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/;

/** `x || 0` y la conversión numérica de JS: vacío, 0, false o no numérico valen 0. */
export function js(x: ValorJs): Decimal {
  if (x instanceof Decimal) return x;
  if (x === null || x === undefined || x === false || x === '') return Decimal.CERO;
  if (x === true) return Decimal.desdeTexto('1');
  if (typeof x === 'number')
    return Number.isFinite(x) ? Decimal.desdeTexto(String(x)) : Decimal.CERO;
  return NUMERO.test(x) ? Decimal.desdeTexto(x.trim()) : Decimal.CERO;
}

/** `nNum` de nomina2.js: `parseInt` (trunca los decimales; un texto vale su prefijo entero). */
export function entero(x: ValorJs): Decimal {
  if (x instanceof Decimal) x = x.toString();
  if (typeof x === 'number') x = Number.isFinite(x) ? String(x) : '';
  if (typeof x !== 'string') return Decimal.CERO;
  // parseInt de un número en notación exponencial ('1e21') toma solo el '1', como JS.
  const m = /^\s*([+-]?\d+)/.exec(x);
  return m ? Decimal.desdeTexto(m[1]) : Decimal.CERO;
}

/**
 * `nrnd(n, p)` de nomina2.js: redondea a múltiplos de 10^p (`Math.round`), y lo que sea menor que
 * 10^p (incluidos los negativos) vale 0.
 */
export function nrnd(n: Decimal, p = 0): Decimal {
  const f = Decimal.desdeTexto(`1e${p}`);
  if (f.mayorQue(n)) return Decimal.CERO;
  return n.dividir(f).redondear(0).multiplicar(f);
}

/** Verdadero en JS: distinto de 0, vacío, null o undefined. */
export function verdadero(x: ValorJs): boolean {
  if (x instanceof Decimal) return x.mayorQue(Decimal.CERO) || Decimal.CERO.mayorQue(x);
  return Boolean(x) && !(typeof x === 'number' && Number.isNaN(x));
}

/** `a == b` de JS entre un valor y un número (`p.id_contrato == 106`). */
export function igualJs(a: ValorJs, b: number): boolean {
  if (a === null || a === undefined) return false;
  if (a instanceof Decimal) return a.toString() === String(b);
  if (typeof a === 'boolean') return (a ? 1 : 0) === b;
  if (typeof a === 'string') return a.trim() === '' ? b === 0 : Number(a) === b;
  return a === b;
}

/** Parte entera hacia −∞ (`Math.floor`). */
export function piso(x: Decimal): Decimal {
  const [entera, fraccion = ''] = x.toString().split('.');
  const t = Decimal.desdeTexto(entera === '-0' ? '0' : entera);
  return Decimal.CERO.mayorQue(x) && /[1-9]/.test(fraccion) ? t.restar(Decimal.desdeTexto('1')) : t;
}

/** `Math.round` de JS: la mitad sube hacia +∞ (−2,5 → −2), a diferencia de `round()` de PHP. */
export function redondearJs(x: Decimal): Decimal {
  return piso(x.sumar(Decimal.desdeTexto('0.5')));
}

/** `Number(x) || 0` de JS. */
export const numero = (x: ValorJs): Decimal => js(x);
