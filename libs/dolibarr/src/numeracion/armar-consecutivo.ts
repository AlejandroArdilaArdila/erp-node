/**
 * Consecutivo con una máscara de numeración de Dolibarr (motor get_next_value; lo usan recibos,
 * egresos, notas contables y promociones): texto fijo, {yy} {yyyy} {mm} {dd} y un contador {000…} global.
 * Devuelve null si la máscara usa algo que aquí no se maneja (reinicios {@…}, tercero, etc.).
 */
export function armarConsecutivo(
  mascara: string,
  fecha: string,
  existentes: string[],
): { like: string; ref: string } | null {
  const [a = '', m = '', d = ''] = fecha.split('-');
  const partes = mascara.split(/(\{[^}]*\})/).filter((x) => x !== '');
  let like = '';
  let regex = '';
  const armar: Array<(n: number) => string> = [];
  let ancho = 0;
  for (const p of partes) {
    const token = /^\{(.*)\}$/.exec(p)?.[1];
    if (token === undefined) {
      like += p.replace(/[\\%_]/g, (c) => `\\${c}`);
      regex += p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      armar.push(() => p);
    } else if (/^0+$/.test(token)) {
      ancho = token.length;
      like += '%';
      regex += '(\\d+)';
      armar.push((n) => String(n).padStart(ancho, '0'));
    } else if (token === 'yy' || token === 'yyyy' || token === 'mm' || token === 'dd') {
      const valor = token === 'yy' ? a.slice(2) : token === 'yyyy' ? a : token === 'mm' ? m : d;
      like += '_'.repeat(valor.length);
      regex += `\\d{${valor.length}}`;
      armar.push(() => valor);
    } else {
      return null;
    }
  }
  if (ancho === 0) return null;
  const re = new RegExp(`^${regex}$`);
  const maximo = existentes.reduce((mx, r) => {
    const x = re.exec(r)?.[1];
    return x ? Math.max(mx, Number(x)) : mx;
  }, 0);
  return { like, ref: armar.map((f) => f(maximo + 1)).join('') };
}
