import { phpHtmlEntityDecode } from '@erp/shared';

/** dol_textishtml($msg, 0) de Dolibarr (core/lib/functions.lib.php). */
export function dolTextIsHtml(original: string): boolean {
  // Sin las URL: 'http://aa?b=1&amp;c=2' no debe contar como HTML.
  const msg = original.replace(/https?:\/\/[^"'\s]+/gi, '');
  return [
    /<(html|link|script|body)/i,
    /<\/textarea/i,
    /<(b|em|i|u)(\s+[^>]+)?>/i,
    /<(br|hr)\/>/i,
    /<(br|hr|div|font|li|p|span|strong|table)>/i,
    /<(br|hr|div|font|li|p|span|strong|table)\s+[^<>/]*\/?>/i,
    /<img\s+[^<>]*src[^<>]*>/i,
    /<a\s+[^<>]*href[^<>]*>/i,
    /<h[0-9]>/i,
    /&[A-Z0-9]{1,6};/i,
    /&#[0-9]{2,3};/i,
    /&#x[a-f0-9][a-f0-9];/i,
  ].some((re) => re.test(msg));
}

/**
 * dol_nl2br(dol_escape_htmltag($t, 0, 1, '', 1)): texto plano a HTML (htmlspecialchars sin <b> ni
 * <strong>, y <br> antes de cada salto de línea).
 */
function textoAHtml(t: string): string {
  const plano = t
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/<\/?(b|strong)>/g, '');
  return plano
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/(\r\n|\n\r|\n|\r)/g, '<br>$1');
}

/**
 * dol_concatdesc($a, $b) de Dolibarr: une dos descripciones con salto de línea, o con "<br>\n" si
 * alguna es HTML (y entonces la que es texto plano se pasa a HTML).
 */
export function dolConcatDesc(a: string, b: string): string {
  const ha = dolTextIsHtml(a);
  const hb = dolTextIsHtml(b);
  const primero = !ha && hb ? textoAHtml(a) : a;
  const union = a !== '' && a !== '0' && b !== '' && b !== '0' ? (ha || hb ? '<br>\n' : '\n') : '';
  const segundo = ha && !hb ? textoAHtml(b) : b;
  return primero + union + segundo;
}

/** html_entity_decode(…, ENT_COMPAT): como el de PHP, sin tocar la comilla simple (&#39;). */
function decodificarCompat(t: string): string {
  const guardadas: string[] = [];
  const marcado = t.replace(/&#0*39;|&#x0*27;/gi, (m) => `\uE000${guardadas.push(m) - 1}\uE001`);
  return phpHtmlEntityDecode(marcado).replace(
    /\uE000(\d+)\uE001/g,
    (_, n: string) => guardadas[Number(n)],
  );
}

/**
 * dol_string_nohtmltag($t) de Dolibarr con los valores por defecto (removelinefeed = 1,
 * removedoublespaces = 1): texto plano en una línea, sin etiquetas ni entidades.
 */
export function dolStringNoHtmlTag(texto: string): string {
  let t = decodificarCompat(texto.replace(/<br[^>]*>/gi, '\n'));
  t = t.replace(/< /g, '__ltspace__').replace(/<:/g, '__lttwopoints__');
  let previo: string;
  do {
    previo = t;
    t = t.replace(/<>/g, '').replace(/<[^<>]+>/g, '');
  } while (t !== previo);
  t = t.replace(/<+([a-z]+)/gi, '$1');
  t = decodificarCompat(t).replace(/\r\n|\r|\n/g, ' ');
  while (t.includes('  ')) t = t.replace(/ {2}/g, ' ');
  return t
    .replace(/__ltspace__/g, '< ')
    .replace(/__lttwopoints__/g, '<:')
    .trim();
}
