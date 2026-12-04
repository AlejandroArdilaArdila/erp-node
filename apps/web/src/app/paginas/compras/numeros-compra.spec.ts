import { aDecimal, decimalCorto, decimalValido } from './numeros-compra';

describe('números de compras', () => {
  it('acepta coma o punto y normaliza a punto', () => {
    expect(decimalValido('12,5')).toBe(true);
    expect(decimalValido(' 3.25 ')).toBe(true);
    expect(aDecimal(' 12,5 ')).toBe('12.5');
  });

  it('rechaza texto, negativos, miles y más de 8 decimales', () => {
    for (const t of ['', 'abc', '-1', '1.000,5', '1,2,3', '0.123456789']) {
      expect(decimalValido(t)).toBe(false);
    }
  });

  it('positivo y máximo', () => {
    expect(decimalValido('0', { positivo: true })).toBe(false);
    expect(decimalValido('0,001', { positivo: true })).toBe(true);
    expect(decimalValido('100', { maximo: 100 })).toBe(true);
    expect(decimalValido('100.01', { maximo: 100 })).toBe(false);
  });

  it('quita los ceros de más de los decimales de la base', () => {
    expect(decimalCorto('24.00000000')).toBe('24');
    expect(decimalCorto('1.50000')).toBe('1.5');
    expect(decimalCorto('1500')).toBe('1500');
    expect(decimalCorto('0.000')).toBe('0');
  });
});
