import { clasificarRango } from '../recargos/clasificacion.js';
import { hhmm, rango, restar, sumaMin } from './horas.js';

describe('Turnos: rangos de horas (horas_turnos.lib.php)', () => {
  it('rango que cruza la medianoche, resta y suma', () => {
    expect(rango('22:00:00', '06:00:00')).toEqual([1320, 1800]);
    expect(rango('08:00', '08:00')).toEqual([480, 1920]);
    expect(restar([[480, 1080]], 600, 720)).toEqual([
      [480, 600],
      [720, 1080],
    ]);
    expect(restar([[480, 1080]], 0, 2000)).toEqual([]);
    expect(
      sumaMin([
        [0, 30],
        [60, 90],
      ]),
    ).toBe(60);
  });

  it('HH:MM módulo 1440 (también de minutos negativos)', () => {
    expect(hhmm(1500)).toBe('01:00');
    expect(hhmm(-30)).toBe('23:30');
  });

  it('minutos en la ventana nocturna: los mismos que el minutosEnVentanaNocturna del PHP', () => {
    // Ahora los da la clasificación única de nomina/recargos (un martes, sin festivos)
    const noche = (desde: string, hasta: string) =>
      clasificarRango({ fecha: '2026-12-01', desde, hasta }, 'ordinaria', {
        calendario: { esFestivo: () => false },
        nocheEn: () => ({ inicio: '21:00', fin: '06:00' }),
        cortePorDia: false,
      })
        .filter((x) => x.categoria === 'nocturna')
        .reduce((t, x) => t + x.minutos, 0);
    expect(noche('22:00', '06:00')).toBe(480);
    expect(noche('18:00', '06:00')).toBe(540);
    expect(noche('06:00', '18:00')).toBe(0);
    expect(noche('03:00', '07:00')).toBe(180);
  });
});
