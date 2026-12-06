/**
 * Máscara de moneda (es-CO): miles con punto y decimales con coma, "1.234.567,89". Sin Angular,
 * para probarla. El modelo siempre es el texto decimal de la API ("1234567.89"; vacío: sin valor).
 */

const DECIMALES = 2;

/** Agrupa los miles de una parte entera (solo dígitos): "1234567" → "1.234.567". */
function miles(entero: string): string {
  return entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Lo escrito en la caja → texto con máscara. Los puntos son de miles (se descartan); la primera
 * coma es el separador decimal (máximo 2 decimales); cualquier otro carácter se ignora.
 */
export function enmascarar(escrito: string): string {
  const limpio = escrito.replace(/[^\d,]/g, '');
  const coma = limpio.indexOf(',');
  const entero = (coma < 0 ? limpio : limpio.slice(0, coma)).replace(/^0+(?=\d)/, '');
  if (coma < 0) return miles(entero);
  const decimales = limpio
    .slice(coma + 1)
    .replace(/,/g, '')
    .slice(0, DECIMALES);
  return `${miles(entero === '' ? '0' : entero)},${decimales}`;
}

/** Texto con máscara → modelo: "1.234,5" → "1234.5"; "1.234," → "1234"; "" → "". */
export function aModelo(mascara: string): string {
  const [entero = '', decimales = ''] = mascara.replace(/\./g, '').split(',');
  if (entero === '' && decimales === '') return '';
  return decimales === '' ? entero || '0' : `${entero || '0'}.${decimales}`;
}

/**
 * Modelo → texto con máscara. Acepta el decimal de la API con punto ("1234.50") o con coma
 * ("1234,5", como se escribía antes); null o vacío → "".
 */
export function desdeModelo(valor: string | number | null | undefined): string {
  if (valor === null || valor === undefined) return '';
  const t = String(valor).trim();
  if (t === '') return '';
  const negativo = t.startsWith('-');
  const [entero = '', decimales] = t.replace(/^-/, '').replace(',', '.').split('.');
  const cuerpo = enmascarar(decimales === undefined ? entero : `${entero},${decimales}`);
  return negativo ? `-${cuerpo}` : cuerpo;
}

/** Cuántos dígitos (y coma) hay antes de la posición `pos`: para dejar el cursor en su sitio. */
export function significativosAntes(texto: string, pos: number): number {
  return texto.slice(0, pos).replace(/[^\d,]/g, '').length;
}

/** Posición en `texto` después de `n` dígitos o comas (la inversa de significativosAntes). */
export function posicionTras(texto: string, n: number): number {
  if (n <= 0) return 0;
  let vistos = 0;
  for (let i = 0; i < texto.length; i++) {
    if (/[\d,]/.test(texto[i] as string)) vistos++;
    if (vistos === n) return i + 1;
  }
  return texto.length;
}
