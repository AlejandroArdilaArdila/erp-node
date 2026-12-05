import { PhpDecimal } from '../php/json.js';
import { Decimal } from './decimal.js';

describe('Decimal (8 decimales exactos)', () => {
  it('suma sin errores de float', () => {
    const total = Decimal.desdeTexto('0.1').sumar(Decimal.desdeTexto('0.2'));
    expect(total.toString()).toBe('0.3');
    expect(0.1 + 0.2).not.toBe(0.3); // lo que hacía apipos
    expect(total.aNumero()).toBe(0.3);
  });

  it.each([
    ['1234.50000000', '1234.5'],
    ['-0.00000001', '-0.00000001'],
    ['0.000000005', '0.00000001'],
    ['-0.000000005', '-0.00000001'],
    ['0.000000004', '0'],
    ['1e3', '1000'],
    ['1.5E-7', '0.00000015'],
    ['.5', '0.5'],
    ['7.', '7'],
    ['-0', '0'],
  ])('desdeTexto(%j) → %s', (texto, esperado) => {
    expect(Decimal.desdeTexto(texto).toString()).toBe(esperado);
  });

  it.each([[''], ['abc'], ['.'], ['1.2.3']])('desdeTexto(%j) → error', (texto) => {
    expect(() => Decimal.desdeTexto(texto)).toThrow();
  });

  it.each([
    [1500.25, '1500.25'],
    [1e-7, '0.0000001'],
    ['12abc', '12'],
    [' 3.5', '3.5'],
    ['abc', '0'],
    [null, '0'],
    [true, '1'],
    [false, '0'],
    [new PhpDecimal(2.75), '2.75'],
    [10n, '10'],
    [['x'], '1'],
    [[], '0'],
    [new Map([['a', 1]]), '1'],
  ])('desdeValorPhp(%s) → %s ((float) de PHP)', (valor, esperado) => {
    expect(Decimal.desdeValorPhp(valor).toString()).toBe(esperado);
  });

  it('resta', () => {
    expect(Decimal.desdeTexto('100').restar(Decimal.desdeTexto('100.01')).toString()).toBe('-0.01');
  });

  it.each([
    ['1.005', 2, '1.01'],
    ['-1.005', 2, '-1.01'],
    ['2.5', 0, '3'],
    ['-2.5', 0, '-3'],
    ['1.004999', 2, '1'],
    ['123.456', 1, '123.5'],
  ])('redondear(%s, %i) → %s (round de PHP, sobre el decimal exacto)', (v, d, r) => {
    expect(Decimal.desdeTexto(v).redondear(d).toString()).toBe(r);
  });

  it('absoluto y mayorQue', () => {
    expect(Decimal.desdeTexto('-3.5').absoluto().toString()).toBe('3.5');
    expect(Decimal.desdeTexto('1.01').mayorQue(Decimal.desdeTexto('1'))).toBe(true);
    expect(Decimal.desdeTexto('1').mayorQue(Decimal.desdeTexto('1'))).toBe(false);
  });

  it('multiplica y divide exacto, redondeando a 8 decimales (la mitad se aleja de cero)', () => {
    const d = (t: string) => Decimal.desdeTexto(t);
    expect(d('8319.32773').multiplicar(d('1.19')).toString()).toBe('9899.9999987');
    expect(d('0.1').multiplicar(d('0.2')).toString()).toBe('0.02');
    expect(d('-1.5').multiplicar(d('3')).toString()).toBe('-4.5');
    expect(d('61000').dividir(d('1.19')).toString()).toBe('51260.50420168');
    expect(d('1').dividir(d('3')).toString()).toBe('0.33333333');
    expect(d('2').dividir(d('3')).toString()).toBe('0.66666667');
    expect(d('-2').dividir(d('3')).toString()).toBe('-0.66666667');
    expect(() => d('1').dividir(Decimal.CERO)).toThrow('división por cero');
  });
});
