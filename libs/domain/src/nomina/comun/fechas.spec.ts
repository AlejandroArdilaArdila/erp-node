import {
  diaSemana,
  esFecha,
  fechaPeriodo,
  fechaPeriodoIso,
  normalizarFecha,
  periodoDeNomina,
  rangoVigencia,
} from './fechas.js';

describe('Nómina: fechas', () => {
  it('valida y normaliza fechas (AAAA-MM-DD o DD/MM/AAAA)', () => {
    expect(esFecha('2026-02-28')).toBe(true);
    expect(esFecha('2026-02-30')).toBe(false);
    expect(esFecha(20261201)).toBe(false);
    expect(normalizarFecha('04/12/2026')).toBe('2026-12-04');
    expect(normalizarFecha('2026-12-04 00:00:00')).toBe('2026-12-04');
    expect(normalizarFecha('31/02/2026')).toBeNull();
    expect(diaSemana('2026-12-06')).toBe(0);
  });

  it('fechas dd/mm/aaaa del liquidador (fechaPeriodoIso)', () => {
    expect(fechaPeriodoIso('01/07/2026')).toBe('2026-07-01');
    expect(fechaPeriodoIso(' 1/7/2026 ')).toBe('2026-07-01');
    expect(fechaPeriodoIso('29/02/2028')).toBe('2028-02-29');
    expect(fechaPeriodoIso('30/02/2026')).toBeNull();
    expect(fechaPeriodoIso('2026-07-01')).toBeNull();
    expect(fechaPeriodoIso(undefined)).toBeNull();
  });

  it('30 de febrero de la pantalla al último día real (totalPayroll)', () => {
    expect(fechaPeriodo('30/02/2026', true)).toBe('2026-02-28');
    expect(fechaPeriodo('30/02/2028', true)).toBe('2028-02-29');
    expect(fechaPeriodo('30/02/2026')).toBeNull();
  });

  it('período de la nómina abierta y vigencia de recurrentes', () => {
    expect(periodoDeNomina({})).toBeNull();
    expect(periodoDeNomina({ inicioPeriodo: '01/07/2026' })).toEqual(['2026-07-01', '2026-07-01']);
    expect(rangoVigencia(null, '2026-12-08')).toEqual(['2026-12-08', '2026-12-08']);
    expect(rangoVigencia(['2026-07-31', '2026-07-01'], 'x')).toEqual(['2026-07-01', '2026-07-31']);
  });
});
