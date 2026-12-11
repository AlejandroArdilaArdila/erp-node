import { describe, expect, it } from 'vitest';
import {
  altoHtmlTcpdf,
  anchoTextoTcpdf,
  LienzoTcpdf,
  lineasHtmlTcpdf,
  lineasTcpdf,
  pintarLienzoTcpdf,
} from './tcpdf-lienzo.js';

describe('anchoTextoTcpdf (GetStringWidth de TCPDF, helvetica 8)', () => {
  // Vectores de TCPDF real (includes/tecnickcom/tcpdf de Dolibarr).
  it.each([
    ['Cuenta', 9.098844444444444],
    ['Facturas', 10.978444444444444],
    ['Débito', 8.156222222222222],
    ['SIN CUENTA', 17.091377777777772],
    // La í de TCPDF mide 251, no 278 como en el AFM de Adobe.
    ['áéíóúñ ÁÉ', 13.103577777777776],
  ])('%s', (t, mm) => expect(anchoTextoTcpdf(t, 'helvetica', 8)).toBeCloseTo(mm, 9));
});

describe('lineasTcpdf (getNumLines)', () => {
  it('parte en el último espacio que cabe', () => {
    expect(
      lineasTcpdf(
        'VENTA DE CUBIERTOS, VAJILLAS, CRISTALERIA, PORCELANAS, CERAMICAS Y OTROS ARTICULOS DE USO DOMESTICO',
        80.96,
        'helvetica',
        8,
      ).map((l) => l.trimEnd()),
    ).toEqual([
      'VENTA DE CUBIERTOS, VAJILLAS, CRISTALERIA,',
      'PORCELANAS, CERAMICAS Y OTROS ARTICULOS DE',
      'USO DOMESTICO',
    ]);
  });
  it('sin espacios corta en el carácter que no cabe; vacío es una línea', () => {
    expect(lineasTcpdf('1234567890', 8, 'helvetica', 8).length).toBeGreaterThan(1);
    expect(lineasTcpdf('', 20, 'helvetica', 8)).toEqual(['']);
  });
});

describe('celdas HTML (writeHTMLCell de TCPDF, helvetica 8, ancho 195)', () => {
  // Altos medidos con TCPDF real.
  it.each([
    ['Observaciones: <br>', 7.155556],
    ['Observaciones: <br>uno<br>dos', 10.683333],
    ['Observaciones: <br>Ajuste de <b>inventario</b>', 7.155556],
    ['Observaciones: <br>Ajuste de <b>inventario</b><br>otra', 10.722845],
    ['Observaciones: <br>Pago con <b>dos</b> medios', 7.195067],
    ['Observaciones: <br><b>a</b> b<br>c', 10.722845],
    ['Observaciones: <br>a <b>b</b> c<br><b>d</b>', 10.722845],
    ['Observaciones: <br><p>parrafo</p>', 14.211111],
    ['Observaciones: <br>a  b\nc', 7.155556],
    ['Observaciones: <br>x<br>', 10.683333],
    ['Observaciones: <br><b>a</b><br><b>b</b><br>c', 14.290134],
    ['Observaciones: <br><i>a</i><br>b', 10.683334],
    ['Observaciones: <br><p>a</p><p>b</p>', 21.266668],
    ['Observaciones: <br>a<p>b</p>c', 21.266668],
  ])('%j', (html, alto) =>
    expect(altoHtmlTcpdf(lineasHtmlTcpdf(html, 195, 'helvetica', 8), 8)).toBeCloseTo(alto, 5),
  );
  it('decodifica entidades y junta espacios', () => {
    expect(lineasHtmlTcpdf('a &quot;b&quot;&nbsp;c<br>  d   e', 195, 'helvetica', 8)).toEqual([
      { texto: 'a "b" c', negrita: false },
      { texto: 'd e', negrita: false },
    ]);
  });
});

describe('LienzoTcpdf', () => {
  it('salto automático a 20 mm del borde y celdas de alto mínimo', () => {
    const l = new LienzoTcpdf('LETTER');
    l.setFont('helvetica', 8);
    l.setY(270);
    l.cell(50, 0, 'abajo');
    expect(l.celdas[0]).toMatchObject({ pagina: 2, y: 10, h: expect.closeTo(3.5278, 4) });
  });
  it('pinta un PDF', async () => {
    const l = new LienzoTcpdf('LEGAL');
    l.setFont('helvetica', 8);
    l.cell(50, 5, 'Hola', 1, 1, 'C', true);
    l.multiCellMedio(40, 10, 'Texto largo que se parte en varias líneas', 'L', 10, 20);
    l.celdaHtml(195, 'Observaciones: <br>uno');
    const pdf = await pintarLienzoTcpdf(l, { titulo: 'x', logo: null, papel: 'LEGAL' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
