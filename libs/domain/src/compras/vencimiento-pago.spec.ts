import { describe, expect, it } from 'vitest';
import { vencimientoPago } from './vencimiento-pago.js';

describe('vencimientoPago (calculate_date_lim_reglement)', () => {
  it('sin condición de pago: la misma fecha', () => {
    expect(vencimientoPago('2026-12-04', null)).toBe('2026-12-04');
  });

  it('tipo 0: suma los días (30D desde el 4 de diciembre: 3 de enero, como integros)', () => {
    expect(vencimientoPago('2026-12-04', { tipo: 0, dias: 30, desplazamiento: 0 })).toBe(
      '2027-01-03',
    );
    expect(vencimientoPago('2026-12-01', { tipo: 0, dias: 30, desplazamiento: 0 })).toBe(
      '2026-12-31',
    );
    expect(vencimientoPago('2026-02-20', { tipo: 0, dias: 10, desplazamiento: 2 })).toBe(
      '2026-03-04',
    );
  });

  it('tipo 1: fin de mes de la fecha más los días', () => {
    expect(vencimientoPago('2026-12-01', { tipo: 1, dias: 30, desplazamiento: 0 })).toBe(
      '2026-12-31',
    );
    expect(vencimientoPago('2026-12-04', { tipo: 1, dias: 30, desplazamiento: 0 })).toBe(
      '2027-01-31',
    );
    expect(vencimientoPago('2027-01-15', { tipo: 1, dias: 14, desplazamiento: 0 })).toBe(
      '2027-01-31',
    );
    expect(vencimientoPago('2027-01-20', { tipo: 1, dias: 10, desplazamiento: 5 })).toBe(
      '2027-02-05',
    );
  });

  it('tipo 2: el día N de este mes o del siguiente', () => {
    expect(vencimientoPago('2026-12-04', { tipo: 2, dias: 0, desplazamiento: 10 })).toBe(
      '2026-12-10',
    );
    expect(vencimientoPago('2026-12-12', { tipo: 2, dias: 0, desplazamiento: 10 })).toBe(
      '2027-01-10',
    );
  });

  it('tipo desconocido: null', () => {
    expect(vencimientoPago('2026-12-04', { tipo: 7, dias: 0, desplazamiento: 0 })).toBeNull();
  });
});
