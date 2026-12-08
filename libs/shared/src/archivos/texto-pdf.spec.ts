import { textoPdf } from './texto-pdf.js';

describe('textoPdf', () => {
  it('deja Windows-1252, cambia signos matemáticos por su equivalente y lo demás por ?', () => {
    expect(textoPdf('Año: 1.234,50 € – «ñ»')).toBe('Año: 1.234,50 € – «ñ»');
    expect(textoPdf('(venta − costo) ≥ 5 ≤ 9 ≠ 0')).toBe('(venta - costo) >= 5 <= 9 <> 0');
    expect(textoPdf('ok 😀 中')).toBe('ok ? ?');
  });
});
