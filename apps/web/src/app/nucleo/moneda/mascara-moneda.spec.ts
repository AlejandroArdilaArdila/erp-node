import {
  aModelo,
  desdeModelo,
  enmascarar,
  posicionTras,
  significativosAntes,
} from './mascara-moneda';

describe('máscara de moneda', () => {
  it.each([
    ['', ''],
    ['1234567', '1.234.567'],
    ['1.2345', '12.345'],
    ['1234,5', '1.234,5'],
    ['1234,567', '1.234,56'],
    [',5', '0,5'],
    ['0005', '5'],
    ['0,', '0,'],
    ['12a3$4', '1.234'],
    ['1,2,3', '1,23'],
  ])('enmascarar(%j) → %j', (escrito, esperado) => {
    expect(enmascarar(escrito)).toBe(esperado);
  });

  it.each([
    ['', ''],
    ['1.234', '1234'],
    ['1.234,', '1234'],
    ['1.234,5', '1234.5'],
    ['0,05', '0.05'],
  ])('aModelo(%j) → %j', (mascara, esperado) => {
    expect(aModelo(mascara)).toBe(esperado);
  });

  it.each([
    [null, ''],
    ['', ''],
    ['600.00', '600,00'],
    ['1234567.5', '1.234.567,5'],
    ['1234,5', '1.234,5'],
    ['-2500', '-2.500'],
    [1500, '1.500'],
  ])('desdeModelo(%j) → %j', (valor, esperado) => {
    expect(desdeModelo(valor)).toBe(esperado);
  });

  it('el cursor queda tras los mismos dígitos al reagrupar', () => {
    // "1234|" + "5" → "12.345|"
    const n = significativosAntes('12345', 5);
    expect(posicionTras('12.345', n)).toBe(6);
    // Cursor tras el "2" de "1.234": sigue tras el "2" al reaplicar la máscara.
    expect(posicionTras('1.234', significativosAntes('1.234', 3))).toBe(3);
    expect(posicionTras('1.234', 0)).toBe(0);
  });
});
