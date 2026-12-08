import {
  diasCalendario,
  diasComputables,
  diasNoComputables,
  dias360,
  esBisiesto,
  rangoSemestre,
  semestreDe,
} from './dias.js';

describe('Prestaciones: días en año comercial de 360', () => {
  it('semestres y años completos', () => {
    expect(dias360('2026-01-01', '2026-06-30')).toBe(180);
    expect(dias360('2026-07-01', '2026-12-31')).toBe(180);
    expect(dias360('2026-01-01', '2026-12-31')).toBe(360);
    expect(dias360('2025-03-10', '2026-03-09')).toBe(360);
  });

  it('el día 31 cuenta como 30, al inicio y al final', () => {
    expect(dias360('2026-01-15', '2026-01-31')).toBe(16);
    expect(dias360('2026-01-31', '2026-02-15')).toBe(16);
    expect(dias360('2026-03-31', '2026-03-31')).toBe(1);
  });

  it('Corrige Dolibarr: un febrero completo vale 30 días (año normal y bisiesto)', () => {
    // diff360 / diffDates del PHP daban 28 y 29
    expect(dias360('2026-02-01', '2026-02-28')).toBe(30);
    expect(dias360('2028-02-01', '2028-02-29')).toBe(30);
    // En bisiesto, el 28 no es el último día: 28 días
    expect(dias360('2028-02-01', '2028-02-28')).toBe(28);
    // Retiro el último día de febrero: enero + febrero = 60
    expect(dias360('2028-01-01', '2028-02-29')).toBe(60);
  });

  it('fechas al revés o inválidas', () => {
    expect(dias360('2026-05-01', '2026-04-30')).toBe(0);
    expect(() => dias360('01/05/2026', '2026-05-31')).toThrow('Fecha inválida');
  });

  it('días calendario y bisiestos', () => {
    expect(diasCalendario('2028-02-01', '2028-02-29')).toBe(29);
    expect(diasCalendario('2026-12-31', '2027-01-01')).toBe(2);
    expect(diasCalendario('2026-01-02', '2026-01-01')).toBe(0);
    expect(esBisiesto(2028)).toBe(true);
    expect(esBisiesto(2100)).toBe(false);
    expect(esBisiesto(2000)).toBe(true);
  });

  it('semestres de la prima', () => {
    expect(rangoSemestre(2026, 2)).toEqual({ desde: '2026-07-01', hasta: '2026-12-31' });
    expect(semestreDe('2026-06-30')).toBe(1);
    expect(semestreDe('2026-07-01')).toBe(2);
  });

  it('Corrige Dolibarr: novedades no computables recortadas al período y sin contar dos veces', () => {
    const r = diasNoComputables(
      [
        { tipo: 'inasistencia_no_remunerada', desde: '2026-03-01', hasta: '2026-03-05' },
        { tipo: 'suspension', desde: '2026-03-04', hasta: '2026-03-06' },
        // Licencia que pasa al otro semestre: solo cuentan 25-30 de junio
        { tipo: 'licencia_no_remunerada', desde: '2026-06-25', hasta: '2026-07-10' },
        // Fuera del período
        { tipo: 'suspension', desde: '2025-12-01', hasta: '2025-12-31' },
      ],
      '2026-01-01',
      '2026-06-30',
    );
    expect(r).toEqual({
      total: 12,
      porTipo: { inasistencia_no_remunerada: 5, suspension: 1, licencia_no_remunerada: 6 },
    });
  });

  it('días computables desde el mayor entre ingreso e inicio', () => {
    expect(
      diasComputables({ ingreso: '2026-03-16', desde: '2026-01-01', corte: '2026-06-30' }),
    ).toMatchObject({ inicio: '2026-03-16', dias360: 105, dias: 105 });
    expect(
      diasComputables({
        ingreso: '2020-01-01',
        desde: '2026-01-01',
        corte: '2026-06-30',
        novedades: [{ tipo: 'suspension', desde: '2026-02-02', hasta: '2026-02-04' }],
      }),
    ).toMatchObject({ inicio: '2026-01-01', dias360: 180, dias: 177 });
    // Más días no computables que trabajados: 0, nunca negativo
    expect(
      diasComputables({
        ingreso: '2026-06-20',
        desde: '2026-01-01',
        corte: '2026-06-30',
        novedades: [{ tipo: 'licencia_no_remunerada', desde: '2026-06-01', hasta: '2026-06-30' }],
      }).dias,
    ).toBe(0);
  });
});
