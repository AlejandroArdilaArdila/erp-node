import { dolConcatDesc, dolStringNoHtmlTag, dolTextIsHtml } from './concatenar-descripcion.js';

describe('dol_concatdesc', () => {
  it('vectores de php83 (Dolibarr core/lib/functions.lib.php)', () => {
    const vectores: Array<[string, string, string]> = [
      ['<p>Hola</p>', 'Lote 1', '<p>Hola</p><br>\nLote 1'],
      ['Hola', 'Lote 1', 'Hola\nLote 1'],
      ['Hola', '<b>x</b>', 'Hola<br>\n<b>x</b>'],
      ['a\nb & c', '<p>x</p>', 'a<br>\nb &amp; c<br>\n<p>x</p>'],
      ['<p>A</p>', 'x <c> y\r\nz', '<p>A</p><br>\nx &lt;c&gt; y<br>\r\nz'],
      ['<p>A</p>', 'a & b "d" > 1\nl2 &amp;x', '<p>A</p><br>\na & b "d" > 1\nl2 &amp;x'],
      ['<br>A', "it's", "<br>A<br>\nit's"],
      ['', 'x', 'x'],
      ['x', '0', 'x0'],
    ];
    for (const [a, b, php] of vectores) expect(dolConcatDesc(a, b)).toBe(php);
  });

  it('dol_textishtml no cuenta las entidades dentro de una URL', () => {
    expect(dolTextIsHtml('ver https://x.co/?a=1&amp;b=2')).toBe(false);
    expect(dolTextIsHtml('A &amp; B')).toBe(true);
  });

  it('dol_string_nohtmltag (vectores de php83)', () => {
    const vectores: Array<[string, string]> = [
      [
        '<p>Gelatina es <b>rica</b>.</p><br>\nLote de diciembre',
        'Gelatina es rica. Lote de diciembre',
      ],
      ['A &amp; B &lt;x&gt; it&#39;s&nbsp;ok', 'A & B it&#39;s\u00a0ok'],
      ['  a\r\n\r\nb   c ', 'a b c'],
      ['< 5 y <:x <abc y <<def', '< 5 y <:x abc y def'],
      ['<a href="/u" title="<u>T</u>">00-1</a>', '00-1'],
      ['caf&eacute; &quot;x&quot;', 'café "x"'],
    ];
    for (const [t, php] of vectores) expect(dolStringNoHtmlTag(t)).toBe(php);
  });
});
