/**
 * Cuentas del egreso libre (sin Angular, para probarlas): débitos, créditos y si cuadra. En
 * centavos enteros para no arrastrar errores de float. La partida doble es exacta (el servidor
 * rechaza cualquier diferencia, a diferencia de integros, que absorbía hasta $2).
 */
import { centavos } from '../compras/pago-egreso-logica';

export interface LineaLibre {
  cuenta: string;
  detalle: string;
  descripcion: string;
  debito: string;
  credito: string;
}

export interface MedioLibre {
  idCuenta: number | null;
  valor: string;
}

/** Centavos de un valor escrito, 0 si está vacío o no es válido. */
const c = (v: string) => (v.trim() === '' ? 0 : (centavos(v) ?? 0));

/** La línea tiene un valor válido en débito o en crédito, solo uno. */
export function valorLineaValido(l: LineaLibre): boolean {
  const d = l.debito.trim() === '' ? 0 : centavos(l.debito);
  const k = l.credito.trim() === '' ? 0 : centavos(l.credito);
  return d !== null && k !== null && d > 0 !== k > 0;
}

export const totalMedios = (ms: MedioLibre[]) => ms.reduce((s, m) => s + c(m.valor), 0);
export const totalDebitos = (ls: LineaLibre[]) => ls.reduce((s, l) => s + c(l.debito), 0);
/** Créditos de las líneas más el dinero que sale de los bancos. */
export const totalCreditos = (ls: LineaLibre[], ms: MedioLibre[]) =>
  ls.reduce((s, l) => s + c(l.credito), 0) + totalMedios(ms);

/** Débitos − créditos (0: cuadra). */
export const diferencia = (ls: LineaLibre[], ms: MedioLibre[]) =>
  totalDebitos(ls) - totalCreditos(ls, ms);

/** ¿Se puede registrar? Tercero, fecha, líneas completas, medios con cuenta sin repetir y cuadra. */
export function egresoListo(
  idTercero: number | null,
  fecha: string,
  lineas: LineaLibre[],
  medios: MedioLibre[],
): boolean {
  const cuentas = medios.map((m) => m.idCuenta);
  return (
    idTercero !== null &&
    /^\d{4}-\d{2}-\d{2}$/.test(fecha) &&
    lineas.length > 0 &&
    lineas.every(
      (l) =>
        l.cuenta.trim() !== '' &&
        l.detalle.trim() !== '' &&
        l.descripcion.trim() !== '' &&
        valorLineaValido(l),
    ) &&
    medios.every((m) => m.idCuenta !== null && c(m.valor) > 0) &&
    new Set(cuentas).size === cuentas.length &&
    diferencia(lineas, medios) === 0 &&
    totalDebitos(lineas) > 0
  );
}
