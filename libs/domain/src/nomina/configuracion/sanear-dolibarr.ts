import { dolStringNoHtmlTag } from '@erp/dolibarr';

/** trim() de PHP (espacio, \t, \n, \r, \0 y \x0B). */
const trimPhp = (v: string) => v.replace(/^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g, '');

const SALTO = '';
const RETORNO = '';

/** dol_string_nohtmltag($t, 0): sin etiquetas ni entidades, conservando los saltos de línea. */
function sinHtmlConSaltos(v: string): string {
  const protegido = v
    .replace(/<br[^>]*>/gi, SALTO)
    .replace(/\n/g, SALTO)
    .replace(/\r/g, RETORNO);
  return trimPhp(dolStringNoHtmlTag(protegido).replaceAll(SALTO, '\n').replaceAll(RETORNO, '\r'));
}

/**
 * GETPOST($v, 'alpha') de Dolibarr (sanitizeVal 'alpha' / 'alphanohtml'): sin etiquetas HTML, sin
 * comillas dobles ni secuencias como ../ o entidades numéricas de & / \ ", y \9 \x \u pasan a /9.
 */
export function alphaDolibarr(v: string): string {
  let out = trimPhp(v);
  for (;;) {
    const antes = out;
    out = sinHtmlConSaltos(out)
      .replace(/\\([0-9xu])/g, '/$1')
      .replace(
        /\.\.\/|\.\.\\|&#38|&#0000038|&#x26|&quot|"|&#34|&#0000034|&#x22|&#47|&#0000047|&#x2F|&#92|&#0000092|&#x5C/gi,
        '',
      );
    if (out === antes) return out;
  }
}

/** GETPOST($v, 'nohtml'): dol_string_nohtmltag($v, 0). */
export function nohtmlDolibarr(v: string): string {
  return sinHtmlConSaltos(v);
}

/** Etiquetas que deja dol_string_onlythesehtmltags (lista "common" de Dolibarr y los comentarios). */
const ETIQUETAS_PERMITIDAS = new Set([
  'html',
  'head',
  'body',
  'article',
  'a',
  'abbr',
  'b',
  'blockquote',
  'br',
  'cite',
  'div',
  'dl',
  'dd',
  'dt',
  'em',
  'font',
  'img',
  'ins',
  'hr',
  'i',
  'li',
  'ol',
  'p',
  'q',
  's',
  'span',
  'strike',
  'strong',
  'title',
  'table',
  'tbody',
  'thead',
  'tfoot',
  'tr',
  'th',
  'td',
  'u',
  'ul',
  'sup',
  'sub',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'footer',
  'header',
  'menu',
  'menuitem',
  'nav',
  'section',
  'comment',
]);

/** Espacios de ancho cero y BOM (dol_htmlwithnojs los cambia por un espacio). */
const ANCHO_CERO = new RegExp('[\\u200B-\\u200D\\uFEFF]', 'g');

/** dol_string_nounprintableascii($t, 0): quita los caracteres de control salvo \\t, \\n, \\r y 0x10, 0x13. */
function sinNoImprimibles(v: string): string {
  return [...v]
    .filter((c) => {
      const n = c.charCodeAt(0);
      return !(n <= 0x08 || (n >= 0x11 && n <= 0x12) || (n >= 0x14 && n <= 0x1f) || n === 0x7f);
    })
    .join('');
}

/** realCharForNumericEntities (waf.inc.php): las entidades numéricas de / : 0-9 A-Z a-z pasan a su carácter. */
function caracterDeEntidad(m: string, cuerpo: string): string {
  const sinPunto = cuerpo.replace(/;$/, '');
  const n = /^x/i.test(sinPunto) ? parseInt(sinPunto.slice(1), 16) : parseInt(sinPunto, 10);
  if ((n >= 47 && n <= 59) || (n >= 65 && n <= 90) || (n >= 97 && n <= 122)) {
    return String.fromCharCode(n);
  }
  return m;
}

/** dol_string_onlythesehtmltags($t, 0, 1, 1): solo etiquetas comunes, sin class ni javascript:. */
function soloEtiquetasComunes(v: string): string {
  let t = sinNoImprimibles(v);
  t = t.replace(/<!--([^>]*)-->/g, '<comment>$1</comment>');
  t = t.replace(/&colon;/gi, ':').replace(/&#58;|&#0+58|&#x3A/gi, '');
  // strip_tags con las permitidas: quita las demás etiquetas (deja su texto) y los comentarios/PHP.
  t = t
    .replace(/<\?[\s\S]*?(\?>|$)/g, '')
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<\/?\s*([a-zA-Z][a-zA-Z0-9-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/g, (etiqueta, nombre) =>
      ETIQUETAS_PERMITIDAS.has(String(nombre).toLowerCase()) ? etiqueta : '',
    );
  t = t.replace(/(<[^>]+)\s+class=((["']).*?\3|\w*)/gi, '$1');
  t = t.replace(/j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/gi, '');
  return t.replace(/<comment>([^>]*)<\/comment>/g, '<!--$1-->');
}

const EVENTOS = [
  /on(mouse|drag|key|load|touch|pointer|select|transition)[a-z]*\s*=/gi,
  /on(abort|after|animation|auxclick|before|blur|cancel|canplay|canplaythrough|change|click|close|command|contentvisibility|context|cuechange|copy|cut)[a-z]*\s*=/gi,
  /on(dblclick|drop|durationchange|emptied|end|ended|error|focus(in|out)?|formdata|gotpointercapture|hashchange|input|invalid)[a-z]*\s*=/gi,
  /on(lost|offline|online|message|pagehide|pageshow)[a-z]*\s*=/gi,
  /on(paste|pause|play|playing|progress|ratechange|rejectionn|reset|resize|scroll|search|security|seeked|seeking|show|stalled|start|submit|suspend)[a-z]*\s*=/gi,
  /on(timeupdate|toggle|unhandled|unload|volumechange|waiting|wheel)[a-z]*\s*=/gi,
  /on(repeat|begin|finish|beforeinput)[a-z]*\s*=/gi,
];

/**
 * Atributos de evento (on*=valor) completos dentro de las etiquetas. En Dolibarr los quita el paso de
 * DOMDocument (MAIN_RESTRICTHTML_ONLY_VALID_HTML, activo por defecto): la regex de eventos deja
 * `"valor"` suelto y en la vuelta siguiente libxml descarta ese atributo sin nombre.
 */
function sinAtributosDeEvento(v: string): string {
  return v.replace(/<[a-zA-Z][^>]*>/g, (etiqueta) =>
    etiqueta.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]*)/gi, ''),
  );
}

/**
 * GETPOST($v, 'restricthtml') de Dolibarr (dol_htmlwithnojs): HTML del editor sin scripts, eventos
 * on*, javascript:, class ni etiquetas fuera de la lista común de Dolibarr. De la normalización con
 * DOMDocument (activa por defecto) solo se reproduce que los atributos on* desaparecen enteros; no se
 * cierran etiquetas ni se recomillan atributos (el HTML del editor ya llega bien formado).
 */
export function restrictHtmlDolibarr(v: string): string {
  let out = v;
  for (;;) {
    const antes = out;
    out = sinAtributosDeEvento(out)
      .replace(ANCHO_CERO, ' ')
      .replace(/&(tab|newline);/gi, ' ')
      .replace(/&#39;/gi, '&apos;')
      .replace(/&#(x?[0-9][0-9a-f]+;?)/gi, (m, c: string) => caracterDeEntidad(m, c))
      .replace(/&#x?[0-9]+/gi, '');
    out = soloEtiquetasComunes(out).replace(/&apos;/gi, '&#39;');
    for (const e of EVENTOS) out = out.replace(e, '');
    out = out.replace(/\son[a-z]+\s*=/gi, ' ');
    if (out === antes) return out;
  }
}
