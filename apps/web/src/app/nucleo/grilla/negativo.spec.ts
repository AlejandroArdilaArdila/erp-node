import { esNegativo, valorDeCampo } from './negativo';

describe('valores negativos de las grillas', () => {
  it('números y textos decimales menores que cero; el cero con signo no', () => {
    expect(esNegativo(-1)).toBe(true);
    expect(esNegativo(-0.01)).toBe(true);
    expect(esNegativo('-1200.00')).toBe(true);
    expect(esNegativo('-0.50')).toBe(true);
    expect(esNegativo('-.5')).toBe(true);
    for (const v of [0, -0, 5, '0', '-0', '-0.00', '1200.00', '', 'ABC-1', null, undefined, NaN]) {
      expect(esNegativo(v)).toBe(false);
    }
    expect(esNegativo(-Infinity)).toBe(false);
  });

  it('campo con ruta', () => {
    expect(valorDeCampo({ a: { b: -3 } }, 'a.b')).toBe(-3);
    expect(valorDeCampo({ a: null }, 'a.b')).toBeUndefined();
    expect(valorDeCampo({ saldo: '-5.00' }, 'saldo')).toBe('-5.00');
  });
});
