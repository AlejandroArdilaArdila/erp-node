import { alphaDolibarr, nohtmlDolibarr, restrictHtmlDolibarr } from './sanear-dolibarr.js';

// Vectores generados con el PHP real: sanitizeVal($v, 'alpha' | 'nohtml' | 'restricthtml') de
// core/lib/functions.lib.php con waf.inc.php y MAIN_RESTRICTHTML_ONLY_VALID_HTML = 1 (el valor por
// defecto de conf.class.php).
describe('saneo de GETPOST como Dolibarr', () => {
  it.each([
    [' <b>230</b> ', '230'],
    ['Ruta "a" ../x \\9', 'Ruta a x /9'],
    ['línea1\nlínea2<br>fin', 'línea1\nlínea2\nfin'],
    ['15001', '15001'],
    ['abc&quot;d', 'abcd'],
  ])('alpha %j', (entrada, esperado) => {
    expect(alphaDolibarr(entrada)).toBe(esperado);
  });

  it.each([
    ['Secreta"1<b>x</b>', 'Secreta"1x'],
    [' <i>clave</i>\n2 ', 'clave\n2'],
  ])('nohtml %j', (entrada, esperado) => {
    expect(nohtmlDolibarr(entrada)).toBe(esperado);
  });

  it.each([
    [
      '<p class="x" style="text-align:center" onclick="alert(1)">Hola <strong>[NOMBRE]</strong></p><script>alert(2)</script>',
      '<p style="text-align:center">Hola <strong>[NOMBRE]</strong></p>alert(2)',
    ],
    [
      '<a href="javascript:alert(3)">x</a> &#65;&amp; <em>y</em>',
      '<a href="alert(3)">x</a> A&amp; <em>y</em>',
    ],
    ['<img src="a.png" onerror=alert(1)><iframe src="x"></iframe>texto', '<img src="a.png">texto'],
  ])('restricthtml %j', (entrada, esperado) => {
    expect(restrictHtmlDolibarr(entrada)).toBe(esperado);
  });
});
