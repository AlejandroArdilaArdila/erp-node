/**
 * Cuentas del pago con comprobante de egreso (sin Angular, para probarlas): qué se paga de cada
 * factura y cuánto sale de cada cuenta. En centavos enteros para no arrastrar errores de float.
 */

const VALOR = /^\d{1,15}([.,]\d{1,2})?$/;

export interface FacturaAPagar {
  id: number;
  pendiente: string;
  marcada: boolean;
  valor: string;
}

export interface MedioDePago {
  idCuenta: number | null;
  valor: string;
}

/** Anticipo del proveedor que se aplica en el pago (vacío: no se aplica). */
export interface AnticipoAAplicar {
  id: number;
  saldo: string;
  valor: string;
}

/** Centavos de un valor escrito ("1.234,5" no: solo 1234,5 o 1234.5); null si no es válido. */
export function centavos(v: string): number | null {
  const t = v.trim();
  if (!VALOR.test(t)) return null;
  const [ent = '0', dec = ''] = t.replace(',', '.').split('.');
  return Number(ent) * 100 + Number(dec.padEnd(2, '0'));
}

export const textoCentavos = (c: number): string =>
  `${Math.trunc(c / 100)}.${String(Math.abs(c % 100)).padStart(2, '0')}`;

/** Valor a pagar válido: mayor que cero y no más de lo pendiente. */
export function valorValido(f: FacturaAPagar): boolean {
  const c = centavos(f.valor);
  const p = centavos(f.pendiente) ?? 0;
  return c !== null && c > 0 && c <= p;
}

export function totalAPagar(facturas: FacturaAPagar[]): number {
  return facturas
    .filter((f) => f.marcada && valorValido(f))
    .reduce((s, f) => s + (centavos(f.valor) ?? 0), 0);
}

export function totalMedios(medios: MedioDePago[]): number {
  return medios.reduce((s, m) => s + (centavos(m.valor) ?? 0), 0);
}

/** Lo aplicado de anticipos (los vacíos no cuentan). */
export function totalAnticipos(anticipos: AnticipoAAplicar[]): number {
  return anticipos.reduce((s, a) => s + (a.valor.trim() === '' ? 0 : (centavos(a.valor) ?? 0)), 0);
}

/** Un anticipo vacío no se aplica; si tiene valor, mayor que cero y no más de su saldo. */
export function anticipoValido(a: AnticipoAAplicar): boolean {
  if (a.valor.trim() === '') return true;
  const c = centavos(a.valor);
  return c !== null && c > 0 && c <= (centavos(a.saldo) ?? 0);
}

/** Lo que falta (positivo) o sobra (negativo) por repartir entre los medios de pago. */
export const porRepartir = (
  facturas: FacturaAPagar[],
  medios: MedioDePago[],
  anticipos: AnticipoAAplicar[] = [],
): number => totalAPagar(facturas) - totalMedios(medios) - totalAnticipos(anticipos);

/**
 * ¿Se puede registrar? Facturas válidas; medios con cuenta (sin repetir) y anticipos dentro de su
 * saldo que suman lo pagado. Sin medios solo si los anticipos lo cubren todo.
 */
export function pagoListo(
  facturas: FacturaAPagar[],
  medios: MedioDePago[],
  fecha: string,
  anticipos: AnticipoAAplicar[] = [],
) {
  const marcadas = facturas.filter((f) => f.marcada);
  const cuentas = medios.map((m) => m.idCuenta);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(fecha) &&
    marcadas.length > 0 &&
    marcadas.every(valorValido) &&
    (medios.length > 0 || totalAnticipos(anticipos) > 0) &&
    medios.every((m) => m.idCuenta !== null && (centavos(m.valor) ?? 0) > 0) &&
    new Set(cuentas).size === cuentas.length &&
    anticipos.every(anticipoValido) &&
    porRepartir(facturas, medios, anticipos) === 0
  );
}

/** Color del vencimiento: vencida (hoy o antes), por vencer (5 días o menos) o al día. */
export type EstadoVencimiento = 'vencida' | 'por-vencer' | 'al-dia';

/** Días de `hoy` a `vence` (fechas AAAA-MM-DD; negativo: ya pasó). */
export function diasParaVencer(vence: string, hoy: string): number {
  const dia = (f: string) => Date.UTC(+f.slice(0, 4), +f.slice(5, 7) - 1, +f.slice(8, 10));
  return Math.round((dia(vence) - dia(hoy)) / 86_400_000);
}

/** Sin fecha de vencimiento: null (sin color). */
export function estadoVencimiento(vence: string | null, hoy: string): EstadoVencimiento | null {
  if (!vence || !/^\d{4}-\d{2}-\d{2}/.test(vence)) return null;
  const dias = diasParaVencer(vence, hoy);
  return dias <= 0 ? 'vencida' : dias <= 5 ? 'por-vencer' : 'al-dia';
}
