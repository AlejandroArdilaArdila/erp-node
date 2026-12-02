/**
 * dol_escape_htmltag($texto) de Dolibarr para texto plano (sin entidades ni etiquetas previas):
 * htmlentities(…, ENT_COMPAT, 'UTF-8'), que escribe &, <, >, " y los caracteres con nombre de
 * entidad HTML 4 (á → &aacute;, ñ → &ntilde;, € → &euro;…); la comilla simple queda igual.
 */
const LATIN1 =
  'nbsp,iexcl,cent,pound,curren,yen,brvbar,sect,uml,copy,ordf,laquo,not,shy,reg,macr,deg,plusmn,sup2,sup3,acute,micro,para,middot,cedil,sup1,ordm,raquo,frac14,frac12,frac34,iquest,Agrave,Aacute,Acirc,Atilde,Auml,Aring,AElig,Ccedil,Egrave,Eacute,Ecirc,Euml,Igrave,Iacute,Icirc,Iuml,ETH,Ntilde,Ograve,Oacute,Ocirc,Otilde,Ouml,times,Oslash,Ugrave,Uacute,Ucirc,Uuml,Yacute,THORN,szlig,agrave,aacute,acirc,atilde,auml,aring,aelig,ccedil,egrave,eacute,ecirc,euml,igrave,iacute,icirc,iuml,eth,ntilde,ograve,oacute,ocirc,otilde,ouml,divide,oslash,ugrave,uacute,ucirc,uuml,yacute,thorn,yuml'.split(
    ',',
  );
const ENTIDADES = new Map<string, string>([
  ['&', 'amp'],
  ['<', 'lt'],
  ['>', 'gt'],
  ['"', 'quot'],
  ...LATIN1.map((nombre, i): [string, string] => [String.fromCharCode(0xa0 + i), nombre]),
  ['€', 'euro'],
  ['–', 'ndash'],
  ['—', 'mdash'],
  ['‘', 'lsquo'],
  ['’', 'rsquo'],
  ['‚', 'sbquo'],
  ['“', 'ldquo'],
  ['”', 'rdquo'],
  ['„', 'bdquo'],
  ['…', 'hellip'],
  ['•', 'bull'],
  ['™', 'trade'],
  ['†', 'dagger'],
  ['‡', 'Dagger'],
  ['‰', 'permil'],
  ['‹', 'lsaquo'],
  ['›', 'rsaquo'],
  ['Œ', 'OElig'],
  ['œ', 'oelig'],
  ['Š', 'Scaron'],
  ['š', 'scaron'],
  ['Ÿ', 'Yuml'],
  ['ƒ', 'fnof'],
  ['ˆ', 'circ'],
  ['˜', 'tilde'],
]);

export function escaparHtmlDolibarr(texto: string): string {
  let salida = '';
  for (const c of texto) {
    const e = ENTIDADES.get(c);
    salida += e ? `&${e};` : c;
  }
  return salida;
}
