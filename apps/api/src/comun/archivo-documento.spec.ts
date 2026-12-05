import { Readable } from 'node:stream';
import { archivoDocumento, tipoEnLinea } from './archivo-documento.js';

const doc = (nombre: string) => ({ flujo: Readable.from(['x']) as never, nombre, tamano: 1 });

describe('archivoDocumento', () => {
  it('solo imágenes, PDF y texto se muestran en línea; SVG y HTML nunca', () => {
    expect(tipoEnLinea('Foto.JPG')).toBe('image/jpeg');
    expect(tipoEnLinea('a.pdf')).toBe('application/pdf');
    expect(tipoEnLinea('logo.svg')).toBeNull();
    expect(tipoEnLinea('pagina.html')).toBeNull();
    expect(tipoEnLinea('sin-extension')).toBeNull();
  });

  it('?ver=1 → inline con su tipo; sin él, o con un tipo inseguro → descarga', () => {
    const h = (nombre: string, ver?: string) => archivoDocumento(doc(nombre), ver).getHeaders();
    expect(h('a.png', '1')).toMatchObject({ type: 'image/png' });
    expect(String(h('a.png', '1').disposition)).toMatch(/^inline;/);
    expect(String(h('a.png').disposition)).toMatch(/^attachment;/);
    expect(h('x.svg', '1')).toMatchObject({ type: 'application/octet-stream' });
    expect(String(h('x.svg', '1').disposition)).toMatch(/^attachment;/);
    expect(String(h('año 1.pdf', '1').disposition)).toContain("filename*=UTF-8''a%C3%B1o%201.pdf");
  });
});
