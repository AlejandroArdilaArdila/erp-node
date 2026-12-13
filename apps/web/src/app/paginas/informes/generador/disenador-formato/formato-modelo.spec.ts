import {
  altoCuerpo,
  formatoEstandar,
  formatoVacio,
  hojaDe,
  nuevoElemento,
  normalizarFormato,
  slugVariable,
} from './formato-modelo';

describe('Formato PDF (modelo de la web)', () => {
  it('normaliza lo guardado y quita la tabla fuera del cuerpo', () => {
    const f = normalizarFormato({
      regiones: { header: { alto: 20, elementos: [{ tipo: 'tabla' }, { tipo: 'texto' }] } },
    });
    expect(f.regiones.header.elementos.map((e) => e.tipo)).toEqual(['texto']);
    expect(f.margen).toBe(10);
    expect(formatoVacio(normalizarFormato(undefined))).toBe(true);
  });

  it('hoja automática y alto del cuerpo', () => {
    const f = normalizarFormato({});
    expect(hojaDe(f, 3)).toEqual({ ancho: 210, alto: 297 });
    expect(hojaDe(f, 9)).toEqual({ ancho: 297, alto: 210 });
    expect(altoCuerpo(f, 3)).toBe(297 - 20 - 25 - 15);
  });

  it('formato estándar y elementos nuevos', () => {
    const f = formatoEstandar(normalizarFormato({}), 'Ventas', 3);
    expect(f.regiones.header.elementos[1].texto).toBe('Ventas');
    expect(f.regiones.body.elementos[0].tipo).toBe('tabla');
    expect(nuevoElemento('linea', 'footer', 190, 15)).toMatchObject({
      x: 0,
      w: 190,
      estilo: 'solido',
    });
    expect(slugVariable('Año fiscal')).toBe('ano_fiscal');
  });
});
