import { describe, expect, it } from 'vitest';
import { valorarHorasExtra } from './horas-extra.js';
import { aplicarNovedades, interesesCesantiasDelPeriodo } from './novedades.js';

const n = (d: unknown) => Number(String(d));

describe('aplicarNovedades (recalcularNovedades)', () => {
  it('ausencias y licencias restan días; la licencia remunerada se paga', () => {
    const f = aplicarNovedades(
      { salary: 3000000, diasPeriodo: 15 },
      {
        mes: 3,
        ausencias: { dias: '3', diasIncapacidad: '3', origenIncapacidad: 1 },
        licencias: { dias: 2, tipo: 1 },
      },
    );
    expect(n(f.diasTrabajados)).toBe(10);
    expect(f.disability).toBe('3');
    expect(n(f.valorLicenciaPeriodo)).toBe(200000);
  });
  it('vacaciones disfrutadas: restan los días calendario, pagan los hábiles y el descanso', () => {
    const f = aplicarNovedades(
      { salary: 3000000, diasPeriodo: 15 },
      { mes: 3, vacaciones: { dias: 7, dias_habiles: 5, valor_vacaciones_trabajadas: '0' } },
    );
    expect(n(f.diasTrabajados)).toBe(8);
    expect(n(f.valorVacacionesPeriodo)).toBe(500000);
    expect(n(f.diasDescansoVacaciones)).toBe(2);
    expect(n(f.customAllowance)).toBe(8);
  });
  it('la prima solo entra en junio y diciembre', () => {
    expect(
      aplicarNovedades({ salary: 1, diasPeriodo: 15 }, { mes: 5, prima: 900 }).valorPrimaPeriodo,
    ).toBe(0);
    expect(
      aplicarNovedades({ salary: 1, diasPeriodo: 15 }, { mes: 6, prima: 900 }).valorPrimaPeriodo,
    ).toBe(900);
  });
  it('intereses de cesantías: último período de enero', () => {
    expect(n(interesesCesantiasDelPeriodo(2, 1, 2, '120000.7'))).toBe(120000);
    expect(n(interesesCesantiasDelPeriodo(2, 1, 1, 120000))).toBe(0);
    expect(n(interesesCesantiasDelPeriodo(3, 2, 1, 120000))).toBe(0);
  });
});

describe('valorarHorasExtra (calcValorHE)', () => {
  const porcentajes = {
    diurna: 25,
    extraNocturna: 75,
    nocturna: 35,
    dominical: 75,
    dominicalNocturna: 110,
    dominicalExtra: 100,
    dominicalExtraNocturna: 150,
  };
  it('extra diurna: hora + 25 %; recargo nocturno: solo el 35 %', () => {
    const r = valorarHorasExtra(
      { salary: 2400000, horas: { diurna: 2, nocturna: 4 } },
      { porcentajes, horasMes: 240 },
    );
    expect(n(r.porCategoria.diurna)).toBe(25000);
    expect(n(r.porCategoria.nocturna)).toBe(14000);
    expect(n(r.total)).toBe(39000);
  });
  it('dominical: solo recargo si el domingo es de su jornada (rotativo); hora + recargo si era su descanso', () => {
    const dentro = valorarHorasExtra(
      { salary: 2400000, es_rotativo: 1, horas: { dominical: 8 } },
      { porcentajes, horasMes: 240 },
    );
    const fuera = valorarHorasExtra(
      { salary: 2400000, semana_habil: 1, horas: { dominical: 8 } },
      { porcentajes, horasMes: 240 },
    );
    expect(n(dentro.porCategoria.dominical)).toBe(60000);
    expect(n(fuera.porCategoria.dominical)).toBe(140000);
  });
});
