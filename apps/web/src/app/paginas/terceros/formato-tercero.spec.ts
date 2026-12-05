import { digitoVerificacion, formatoPesos, nombrePais, sinTildes } from './formato-tercero';

describe('formato de la ficha de terceros', () => {
  it('DV igual que getDV de integros (vectores del PHP real)', () => {
    expect(digitoVerificacion('900123456')).toBe(8);
    expect(digitoVerificacion('860.002.538')).toBe(1);
    expect(digitoVerificacion('1015400000')).toBe(2);
    expect(digitoVerificacion('AB12')).toBeNull();
    expect(digitoVerificacion('')).toBeNull();
  });

  it('busca sin tildes ni mayúsculas', () => {
    expect(sinTildes('Bogotá, D.C.')).toBe('bogota, d.c.');
  });

  it('país en español por su código, o la etiqueta si no hay código', () => {
    expect(nombrePais('ES', 'Spain')).toBe('España');
    expect(nombrePais(null, 'Kosovo')).toBe('Kosovo');
  });

  it('pesos colombianos', () => {
    expect(formatoPesos('1500000.00').replace(/\s/g, ' ')).toBe('$ 1.500.000');
    expect(formatoPesos('x')).toBe('x');
  });
});
