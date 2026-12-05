import { escaparHtmlDolibarr } from './escapar-html.js';

describe('escaparHtmlDolibarr (htmlentities ENT_COMPAT de dol_escape_htmltag)', () => {
  // Vectores de php83 -r 'echo htmlentities($t, ENT_COMPAT, "UTF-8");'
  it.each([
    ['Mañana', 'Ma&ntilde;ana'],
    ['Tarde & noche <b>', 'Tarde &amp; noche &lt;b&gt;'],
    [`O'Brien "x"`, `O'Brien &quot;x&quot;`],
    ['Café — 10 €…', 'Caf&eacute; &mdash; 10 &euro;&hellip;'],
    ['Ñandú ü', '&Ntilde;and&uacute; &uuml;'],
  ])('%s', (entrada, salida) => {
    expect(escaparHtmlDolibarr(entrada)).toBe(salida);
  });
});
