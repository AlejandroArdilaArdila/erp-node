import {
  diaSiguiente,
  esDiaValido,
  formatearFecha,
  formatearFechaHora,
  inicioDelDia,
  leerFechaHora,
  sumarDias,
} from './reloj.js';

describe('fechas locales', () => {
  const fecha = new Date(2026, 10, 27, 9, 5, 7); // 27-nov-2026 09:05:07 local

  it('formatea como MySQL/Dolibarr', () => {
    expect(formatearFechaHora(fecha)).toBe('2026-11-27 09:05:07');
    expect(formatearFecha(fecha)).toBe('2026-11-27');
  });

  it('calcula inicio del día y suma días cruzando mes y año', () => {
    expect(formatearFechaHora(inicioDelDia(fecha))).toBe('2026-11-27 00:00:00');
    expect(formatearFecha(sumarDias(new Date(2026, 11, 31), 1))).toBe('2027-01-01');
  });

  it('lee lo que entrega MySQL', () => {
    expect(formatearFechaHora(leerFechaHora('2026-11-27 23:59:58'))).toBe('2026-11-27 23:59:58');
    expect(formatearFechaHora(leerFechaHora('2026-11-27'))).toBe('2026-11-27 00:00:00');
  });
});

describe('esDiaValido y diaSiguiente', () => {
  it.each([
    ['2026-11-29', true],
    ['2024-02-29', true],
    ['2026-02-29', false],
    ['2026-13-01', false],
    ['2026-1-01', false],
    ['2026-11-29 10:00', false],
    ['abc', false],
  ])('esDiaValido(%j) → %j', (texto, esperado) => {
    expect(esDiaValido(texto)).toBe(esperado);
  });

  it.each([
    ['2026-11-29', '2026-11-30'],
    ['2026-11-30', '2026-12-01'],
    ['2026-12-31', '2027-01-01'],
    ['2024-02-28', '2024-02-29'],
  ])('diaSiguiente(%j) → %j', (dia, esperado) => {
    expect(diaSiguiente(dia)).toBe(esperado);
  });
});
