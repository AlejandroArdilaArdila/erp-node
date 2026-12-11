import {
  acomodarDia,
  esDeDiaCompleto,
  moverPeriodo,
  rangoVista,
  semanasMes,
  sumarMinutos,
  tituloPeriodo,
  tocaDia,
} from './calendario';

const ev = (inicio: string, fin: string, todoElDia = false) => ({ inicio, fin, todoElDia });

describe('calendario de la agenda', () => {
  it('el mes va de lunes a domingo con las semanas que haga falta', () => {
    const s = semanasMes('2026-12-10');
    expect(s.length).toBe(5);
    expect(s[0]?.[0]).toBe('2026-11-30');
    expect(s.at(-1)?.[6]).toBe('2027-01-03');
    expect(rangoVista('mes', '2026-12-10')).toEqual({ desde: '2026-11-30', hasta: '2027-01-03' });
  });

  it('rangos de semana, día y lista', () => {
    expect(rangoVista('semana', '2026-12-10')).toEqual({
      desde: '2026-12-07',
      hasta: '2026-12-13',
    });
    expect(rangoVista('dia', '2026-12-10')).toEqual({ desde: '2026-12-10', hasta: '2026-12-10' });
    expect(rangoVista('lista', '2026-02-10')).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' });
  });

  it('mover el período', () => {
    expect(moverPeriodo('mes', '2026-01-31', 1)).toBe('2026-02-01');
    expect(moverPeriodo('semana', '2026-12-10', -1)).toBe('2026-12-03');
    expect(moverPeriodo('dia', '2026-12-31', 1)).toBe('2027-01-01');
  });

  it('títulos en español', () => {
    expect(tituloPeriodo('mes', '2026-12-10')).toBe('Diciembre de 2026');
    expect(tituloPeriodo('semana', '2026-12-10')).toBe('7 de dic – 13 de dic 2026');
    expect(tituloPeriodo('dia', '2026-12-10')).toBe('Jueves, 10 de diciembre de 2026');
  });

  it('qué días toca un evento; medianoche no cuenta para el día siguiente', () => {
    const e = ev('2026-12-09 22:00:00', '2026-12-11 00:00:00');
    expect(
      ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map((d) => tocaDia(e, d)),
    ).toEqual([false, true, true, false]);
    expect(esDeDiaCompleto(e)).toBe(true);
    expect(esDeDiaCompleto(ev('2026-12-09 09:00:00', '2026-12-09 10:00:00'))).toBe(false);
  });

  it('los que se cruzan van lado a lado', () => {
    const a = ev('2026-12-10 09:00:00', '2026-12-10 10:00:00');
    const b = ev('2026-12-10 09:30:00', '2026-12-10 11:00:00');
    const c = ev('2026-12-10 12:00:00', '2026-12-10 12:00:00');
    const u = acomodarDia([c, b, a], '2026-12-10');
    expect(u.map((x) => [x.desde, x.hasta, x.columna, x.columnas])).toEqual([
      [540, 600, 0, 2],
      [570, 660, 1, 2],
      [720, 740, 0, 1],
    ]);
  });

  it('sumar minutos cruza días y meses', () => {
    expect(sumarMinutos('2026-12-31 23:30:00', 45)).toBe('2027-01-01 00:15:00');
    expect(sumarMinutos('2026-03-01 00:10:00', -20)).toBe('2026-02-28 23:50:00');
  });
});
