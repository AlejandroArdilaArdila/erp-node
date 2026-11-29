import { phpNumberFormat, phpRound } from './numeros.js';
import { phpHtmlEntityDecode, phpStrtolower, phpUcfirst } from './texto.js';

// Vectores generados con php84 (round, number_format, html_entity_decode, strtolower, ucfirst).
describe('phpRound / phpNumberFormat', () => {
  it.each([
    [0.285, 2, 0.29],
    [1.955, 2, 1.96],
    [-2.5, 0, -3],
    [2.5, 0, 3],
    [0.49999999999999994, 6, 0.5],
    [0.49999999999999994, 0, 0],
    [1.0000005, 6, 1.000001],
    [5241.176470588235, 6, 5241.176471],
    [-6680.5, 0, -6681],
  ])('round(%s, %s) = %s', (valor, decimales, esperado) => {
    expect(phpRound(valor, decimales)).toBe(esperado);
  });

  it('number_format agrupa miles y redondea como PHP', () => {
    expect(phpNumberFormat(123456.7850000001, 2, ',', '.')).toBe('123.456,79');
    expect(phpNumberFormat(-2.5, 2, ',', '.')).toBe('-2,50');
    expect(phpNumberFormat(1.005, 2, ',', '.')).toBe('1,01');
  });
});

describe('phpHtmlEntityDecode / phpStrtolower / phpUcfirst', () => {
  it.each([
    ['Hola &AMP; Adiós', 'Hola & adiós', 'Hola &AMP; Adiós'],
    [
      '&NTILDE;and&uacute; &#39;x&#x27; &apos; &nbsp;|',
      "ñandú 'x' &apos;  |",
      "&NTILDE;andú 'x' &apos;  |",
    ],
    ['ÁRBOL Verde', 'Árbol verde', 'ÁRBOL Verde'],
    ['&#0;&#128;&#65;&#xD800;&amp', '&#0;&#128;A&#xd800;&amp', '&#0;&#128;A&#xD800;&amp'],
    ['&lt;b&gt;&quot;&euro;&#8364;&hellip;&Oacute;', '<b>"€€…ó', '<b>"€€…Ó'],
  ])('%s', (texto, conMinusculas, solo) => {
    expect(phpHtmlEntityDecode(phpUcfirst(phpStrtolower(texto)))).toBe(conMinusculas);
    expect(phpHtmlEntityDecode(texto)).toBe(solo);
  });
});
