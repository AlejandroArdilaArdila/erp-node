import { rangoAnterior, rangoPeriodo, ultimosDoceMeses, variacion } from './periodos.js';

// Martes 15-dic-2026 14:30 (hora local).
const AHORA = new Date(2026, 11, 15, 14, 30, 0);

describe('rangoPeriodo (hora local, [desde, hasta) hasta mañana 00:00)', () => {
  it.each([
    ['hoy', '2026-12-15 00:00:00'],
    ['semana', '2026-12-14 00:00:00'], // lunes
    ['mes', '2026-12-01 00:00:00'],
    ['anio', '2026-01-01 00:00:00'],
    ['12m', '2026-01-01 00:00:00'],
  ] as const)('%s desde %s', (periodo, desde) => {
    expect(rangoPeriodo(periodo, AHORA)).toEqual({ desde, hasta: '2026-12-16 00:00:00' });
  });

  it('semana: el domingo pertenece a la semana que empezó el lunes anterior', () => {
    expect(rangoPeriodo('semana', new Date(2026, 11, 20, 9)).desde).toBe('2026-12-14 00:00:00');
  });

  it('12m cruza el año', () => {
    expect(rangoPeriodo('12m', new Date(2026, 1, 10)).desde).toBe('2025-03-01 00:00:00');
  });
});

describe('rangoAnterior (el mismo tramo del periodo anterior)', () => {
  it('hoy → el mismo día de la semana pasada', () => {
    expect(rangoAnterior('hoy', AHORA)).toEqual({
      desde: '2026-12-08 00:00:00',
      hasta: '2026-12-09 00:00:00',
    });
  });

  it('semana → lunes a martes de la semana pasada', () => {
    expect(rangoAnterior('semana', AHORA)).toEqual({
      desde: '2026-12-07 00:00:00',
      hasta: '2026-12-09 00:00:00',
    });
  });

  it('mes → el mes anterior hasta el mismo día', () => {
    expect(rangoAnterior('mes', AHORA)).toEqual({
      desde: '2026-11-01 00:00:00',
      hasta: '2026-11-16 00:00:00',
    });
  });

  it('mes: el 31 de marzo se compara con todo febrero (sin saltar a marzo)', () => {
    expect(rangoAnterior('mes', new Date(2026, 2, 31, 10))).toEqual({
      desde: '2026-02-01 00:00:00',
      hasta: '2026-03-01 00:00:00',
    });
  });

  it('mes: en enero compara con diciembre del año anterior', () => {
    expect(rangoAnterior('mes', new Date(2027, 0, 5))).toEqual({
      desde: '2026-12-01 00:00:00',
      hasta: '2026-12-06 00:00:00',
    });
  });

  it('año → el año anterior hasta la misma fecha (29-feb → 28-feb)', () => {
    expect(rangoAnterior('anio', AHORA)).toEqual({
      desde: '2025-01-01 00:00:00',
      hasta: '2025-12-16 00:00:00',
    });
    expect(rangoAnterior('anio', new Date(2028, 1, 29)).hasta).toBe('2027-03-01 00:00:00');
  });

  it('12m → los 12 meses anteriores', () => {
    expect(rangoAnterior('12m', AHORA)).toEqual({
      desde: '2025-01-01 00:00:00',
      hasta: '2026-01-01 00:00:00',
    });
  });
});

describe('ultimosDoceMeses y variacion', () => {
  it('12 meses terminando en el actual', () => {
    const meses = ultimosDoceMeses(new Date(2026, 1, 10));
    expect(meses).toHaveLength(12);
    expect(meses[0]).toBe('2025-03');
    expect(meses[11]).toBe('2026-02');
  });

  it.each([
    ['150.00', '100.00', 50],
    ['50.00', '100.00', -50],
    ['100.00', '0.00', null],
    ['10.00', '-20.00', 150],
    ['1.00', '3.00', -66.7],
  ])('variacion(%s, %s) = %s', (a, b, esperado) => {
    expect(variacion(a, b)).toBe(esperado);
  });
});
