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

/** Lo que falta (positivo) o sobra (negativo) por repartir entre los medios de pago. */
export const porRepartir = (facturas: FacturaAPagar[], medios: MedioDePago[]): number =>
  totalAPagar(facturas) - totalMedios(medios);

/** ¿Se puede registrar? Facturas válidas, medios con cuenta (sin repetir) que suman lo pagado. */
export function pagoListo(facturas: FacturaAPagar[], medios: MedioDePago[], fecha: string) {
  const marcadas = facturas.filter((f) => f.marcada);
  const cuentas = medios.map((m) => m.idCuenta);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(fecha) &&
    marcadas.length > 0 &&
    marcadas.every(valorValido) &&
    medios.length > 0 &&
    medios.every((m) => m.idCuenta !== null && (centavos(m.valor) ?? 0) > 0) &&
    new Set(cuentas).size === cuentas.length &&
    porRepartir(facturas, medios) === 0
  );
}
