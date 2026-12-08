import { Festivos, periodo, periodoActual, semanasDelMes, tipoNomina } from './calendario.js';
import { diaIso, esFecha, fechasEntre, lunesDe, masDias } from './fechas.js';

describe('Nómina: calendario y períodos (NominaTurnos)', () => {
  it('fechas', () => {
    expect(esFecha('2026-02-29')).toBe(false);
    expect(esFecha('2028-02-29')).toBe(true);
    expect(esFecha('2026-12-8')).toBe(false);
    expect(masDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(diaIso('2026-12-06')).toBe(7);
    expect(lunesDe('2026-12-06')).toBe('2026-11-30');
    expect(lunesDe('2026-12-07')).toBe('2026-12-07');
    expect(fechasEntre('2026-12-30', '2027-01-02')).toHaveLength(4);
  });

  it('semanas del mes de lunes a domingo (getSemanasDelMes)', () => {
    const s = semanasDelMes(2026, 12);
    expect(s[0]).toEqual({ numero: 1, inicio: '2026-11-30', fin: '2026-12-06' });
    expect(s.at(-1)).toEqual({ numero: 5, inicio: '2026-12-28', fin: '2027-01-03' });
    expect(s).toHaveLength(5);
  });

  it('período según TIPO_NOMINA (getPeriodo) con días reales', () => {
    expect(periodo(3, 2026, 2, null)).toEqual({ inicio: '2026-02-01', fin: '2026-02-28' });
    expect(periodo(2, 2026, 2, 1)).toEqual({ inicio: '2026-02-01', fin: '2026-02-15' });
    expect(periodo(2, 2026, 2, 2)).toEqual({ inicio: '2026-02-16', fin: '2026-02-28' });
    expect(periodo(2, 2026, 2, null)).toEqual({ inicio: '2026-02-01', fin: '2026-02-15' });
    expect(periodo(1, 2026, 12, 2)).toEqual({ inicio: '2026-12-07', fin: '2026-12-13' });
    // Semana que no existe: la última, como end($semanas)
    expect(periodo(1, 2026, 12, 9)).toEqual({ inicio: '2026-12-28', fin: '2027-01-03' });
    expect(periodo(7, 2026, 4, null)).toEqual({ inicio: '2026-04-01', fin: '2026-04-30' });
  });

  it('período actual (getPeriodoActual)', () => {
    expect(periodoActual(2, '2026-12-16')).toMatchObject({
      anio: 2026,
      mes: 12,
      subperiodo: 2,
      inicio: '2026-12-16',
      fin: '2026-12-31',
    });
    expect(periodoActual(1, '2026-12-09')).toMatchObject({ subperiodo: 2, inicio: '2026-12-07' });
    expect(periodoActual(3, '2026-12-09').subperiodo).toBeNull();
  });

  it('TIPO_NOMINA: mensual si no está o vale 0', () => {
    expect(tipoNomina(undefined)).toBe(3);
    expect(tipoNomina('0')).toBe(3);
    expect(tipoNomina('2')).toBe(2);
  });

  it('festivos de llx_festivos_anios', () => {
    const f = Festivos.desdeJson([
      '{"2026-12-08":"Inmaculada Concepción","2026-12-25":"Navidad","2026-12-31":null}',
      'no es json',
      '[1,2]',
    ]);
    expect(f.nombre('2026-12-08')).toBe('Inmaculada Concepción');
    expect(f.esFestivo('2026-12-31')).toBe(false);
    expect(f.esFestivoODomingo('2026-12-06')).toBe(true);
    expect(f.esFestivoODomingo('2026-12-07')).toBe(false);
    expect(f.tipoDia('2026-12-25')).toBe('festivo');
    expect(f.tipoDia('2026-12-13')).toBe('domingo');
    expect(new Festivos(new Map([['2026-12-13', 'X']])).tipoDia('2026-12-13')).toBe(
      'domingo_festivo',
    );
  });
});
