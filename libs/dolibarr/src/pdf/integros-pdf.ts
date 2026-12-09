/**
 * Auxiliares de texto de los formatos PDF propios de integros (integros_pdf.lib.php): detectar
 * HTML como dol_textishtml, pasarlo a texto plano y sustituir las variables propias
 * (integros_pdf_sustituir). Los usan los PDF de compras y de ventas.
 */

const ETIQUETA_HTML =
  /<\/?(br|p|div|span|b|i|u|strong|em|ul|ol|li|table|tbody|tr|td|th|font|img|h[1-6]|a|html|body|hr|blockquote|pre|center|sup|sub|s|strike)\b[^>]*>/i;
const ENTIDAD = /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;
/** dol_textishtml: el texto trae etiquetas o entidades HTML. */
export const esHtml = (t: string) => ETIQUETA_HTML.test(t) || ENTIDAD.test(t);

const ENTIDADES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  ntilde: 'ñ',
  Ntilde: 'Ñ',
  uuml: 'ü',
  Uuml: 'Ü',
  iexcl: '¡',
  iquest: '¿',
  deg: '°',
  ordm: 'º',
  ordf: 'ª',
  euro: '€',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
};
function decodificar(t: string): string {
  return t.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (todo, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : todo;
    }
    return ENTIDADES[e] ?? todo;
  });
}

/** htmlATextoPlano del formato: texto de CKEditor a texto plano, conservando los saltos. */
export function htmlATextoPlano(html: string): string {
  let t = html.replace(/\r\n|\r/g, '\n');
  if (esHtml(t)) {
    t = t
      .replace(/\n/g, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n');
    t = decodificar(t.replace(/<[^>]*>/g, ''));
  }
  const lineas = t.split('\n').map((l) => l.trim());
  return lineas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** dol_string_nohtmltag(texto, 1) de la etiqueta y la descripción de la línea. */
export function sinHtml(t: string): string {
  if (!esHtml(t)) return t.trim();
  return decodificar(t.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')).trim();
}

const escaparHtml = (t: string) =>
  t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * integros_pdf_sustituir: quita la línea o párrafo que usa una variable propia vacía y reemplaza
 * las propias. Las variables estándar de Dolibarr (__REF__, __MYCOMPANY_NAME__…) quedan como
 * están (pendiente en docs/pendientes-equipo.md).
 */
export function sustituirVariables(texto: string, vars: Record<string, string>): string {
  if (texto === '' || !texto.includes('__')) return texto;
  const vacias = Object.keys(vars).filter((k) => vars[k].trim() === '');
  let salida = texto;
  if (vacias.length) {
    const partes = texto.split(/(<\/p>|<\/li>|<br\s*\/?>|\n)/i);
    salida = '';
    for (let i = 0; i < partes.length; i += 2) {
      const seg = partes[i] ?? '';
      const sep = partes[i + 1] ?? '';
      if (vacias.some((k) => seg.includes(k))) {
        // Conserva las etiquetas que abren estructura (ej. <ol>), sin el <p>/<li> de la línea.
        salida += (seg.match(/<[^>]+>/g) ?? []).join('').replace(/<(p|li)\b[^>]*>/gi, '');
        continue;
      }
      salida += seg + sep;
    }
  }
  const html = esHtml(salida);
  for (const [k, v] of Object.entries(vars)) {
    salida = salida.split(k).join(html ? escaparHtml(v) : v);
  }
  return salida;
}
