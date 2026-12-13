/** Pesos DIAN del dígito de verificación, del dígito de la derecha hacia la izquierda. */
const PESOS_DV = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

/**
 * DV DIAN de un NIT (módulo 11), para mostrarlo mientras se escribe. Es el mismo cálculo de la API
 * (libs/domain/src/terceros/codigos-tercero.ts); null si no son solo dígitos o son más de 15.
 */
export function digitoVerificacion(nit: string | null): number | null {
  const limpio = (nit ?? '').replace(/[\s.,-]/g, '');
  if (!/^\d{1,15}$/.test(limpio)) return null;
  let suma = 0;
  for (let i = 0; i < limpio.length; i++) {
    suma += Number(limpio[limpio.length - 1 - i]) * (PESOS_DV[i] ?? 0);
  }
  const residuo = suma % 11;
  return residuo > 1 ? 11 - residuo : residuo;
}

/** Texto en minúsculas y sin tildes, para buscar. */
export function sinTildes(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

const nombresRegion = (() => {
  try {
    return new Intl.DisplayNames(['es'], { type: 'region' });
  } catch {
    return null;
  }
})();

/** Nombre del país en español (llx_c_country trae la etiqueta en inglés). */
export function nombrePais(codigo: string | null, etiqueta: string): string {
  if (!codigo || !nombresRegion) return etiqueta;
  try {
    return nombresRegion.of(codigo.toUpperCase()) ?? etiqueta;
  } catch {
    return etiqueta;
  }
}

const pesos = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Monto (texto decimal de la API) en pesos, siempre con dos decimales: "$ 1.500.000,00". Solo para mostrar. */
export function formatoPesos(valor: string): string {
  const n = Number(valor);
  return Number.isFinite(n) ? pesos.format(n) : valor;
}
