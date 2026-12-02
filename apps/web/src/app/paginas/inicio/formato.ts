/**
 * Formatos del tablero (es-CO). Los montos llegan de la API como texto decimal exacto; aquí solo se
 * convierten a número para MOSTRARLOS (redondeados a pesos), nunca para calcular.
 */
const PESOS = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});
const PESOS_CORTOS = new Intl.NumberFormat('es-CO', {
  notation: 'compact',
  maximumFractionDigits: 1,
});
const NUMERO = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** "$ 1.234.567" */
export function pesos(monto: string | number | null | undefined): string {
  return PESOS.format(Number(monto ?? 0)).replace(/ /g, ' ');
}

/** "$1,2 M" para ejes y etiquetas compactas. */
export function pesosCortos(monto: string | number): string {
  return `$${PESOS_CORTOS.format(Number(monto)).replace(/ /g, ' ')}`;
}

/** "1.234,5" */
export function numero(valor: string | number | null | undefined): string {
  return NUMERO.format(Number(valor ?? 0));
}

/** "+12,5 %" / "−3 %" / "" si no hay base de comparación. */
export function porcentaje(valor: number | null): string {
  if (valor === null) return '';
  const signo = valor > 0 ? '+' : valor < 0 ? '−' : '';
  return `${signo}${NUMERO.format(Math.abs(valor))} %`;
}

/** 'YYYY-MM' → "nov" (con el año corto si se pide: "nov 25"). */
export function nombreMes(clave: string, conAnio = false): string {
  const mes = MESES[Number(clave.slice(5, 7)) - 1] ?? clave;
  return conAnio ? `${mes} ${clave.slice(2, 4)}` : mes;
}

/** 'YYYY-MM-DD[ HH:mm:ss]' local → Date. */
export function leerFecha(texto: string): Date {
  const [d, h = '00:00:00'] = texto.split(' ');
  const [a, m, dia] = (d ?? '').split('-').map(Number);
  const [hh, mm, ss] = h.split(':').map(Number);
  return new Date(a ?? 0, (m ?? 1) - 1, dia ?? 1, hh ?? 0, mm ?? 0, ss ?? 0);
}

/** "28 nov" o "28 nov 4:17 PM" (con hora si el texto la trae). */
export function fechaCorta(texto: string | null): string {
  if (!texto) return '';
  const f = leerFecha(texto);
  const base = `${f.getDate()} ${MESES[f.getMonth()]}`;
  if (!texto.includes(' ')) return base;
  const h = f.getHours();
  const hora = `${h % 12 === 0 ? 12 : h % 12}:${String(f.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  return `${base} ${hora}`;
}

/** "hace 5 min", "hace 3 h", "hace 2 días" (o la fecha corta si pasó más de una semana). */
export function hace(texto: string, ahora: Date = new Date()): string {
  const minutos = Math.floor((ahora.getTime() - leerFecha(texto).getTime()) / 60_000);
  if (minutos < 1) return 'ahora';
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.floor(horas / 24);
  if (dias <= 7) return dias === 1 ? 'ayer' : `hace ${dias} días`;
  return fechaCorta(texto);
}

/** Etiqueta de un periodo para los selectores. */
export const ETIQUETA_PERIODO: Record<string, string> = {
  hoy: 'Hoy',
  semana: 'Semana',
  mes: 'Mes',
  anio: 'Año',
  '12m': '12 meses',
};
