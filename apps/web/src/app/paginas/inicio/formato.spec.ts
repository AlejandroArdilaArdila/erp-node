import { fechaCorta, hace, nombreMes, pesos, porcentaje } from './formato';

describe('formato del tablero', () => {
  it('pesos sin decimales con separador de miles', () => {
    expect(pesos('11129326.00')).toBe('$ 11.129.326');
    expect(pesos('0.00')).toBe('$ 0');
    expect(pesos(null)).toBe('$ 0');
  });

  it('porcentaje con signo; vacío sin base de comparación', () => {
    expect(porcentaje(12.5)).toBe('+12,5 %');
    expect(porcentaje(-3)).toBe('−3 %');
    expect(porcentaje(0)).toBe('0 %');
    expect(porcentaje(null)).toBe('');
  });

  it('meses y fechas cortas en hora local', () => {
    expect(nombreMes('2026-11')).toBe('nov');
    expect(nombreMes('2025-01', true)).toBe('ene 25');
    expect(fechaCorta('2026-11-28')).toBe('28 nov');
    expect(fechaCorta('2026-11-28 06:05:00')).toBe('28 nov 6:05 AM');
    expect(fechaCorta('2026-11-28 18:40:00')).toBe('28 nov 6:40 PM');
  });

  it('hace: minutos, horas, ayer, días y fecha si pasó una semana', () => {
    const ahora = new Date(2026, 11, 15, 12, 0, 0);
    expect(hace('2026-12-15 11:55:00', ahora)).toBe('hace 5 min');
    expect(hace('2026-12-15 09:00:00', ahora)).toBe('hace 3 h');
    expect(hace('2026-12-14 09:00:00', ahora)).toBe('ayer');
    expect(hace('2026-12-12 09:00:00', ahora)).toBe('hace 3 días');
    expect(hace('2026-11-28 09:00:00', ahora)).toBe('28 nov 9:00 AM');
  });
});
