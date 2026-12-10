import { describe, expect, it } from 'vitest';
import {
  actividadAHtml,
  errorCruceConJornada,
  errorRango,
  horasDelRango,
  salidaTardia,
} from './reglas-horas-extra.js';

describe('horas extra de Mi jornada', () => {
  it('valida el rango y la actividad', () => {
    expect(errorRango('7:00', '08:00', 'x')).toBe('Hora inválida.');
    expect(errorRango('18:00', '18:00', 'x')).toBe(
      'La hora "hasta" debe ser posterior a la hora "desde".',
    );
    expect(errorRango('18:00', '19:00', '  ')).toBe('Debes indicar la actividad realizada.');
    expect(errorRango('18:00', '19:30', 'Inventario')).toBeNull();
    expect(horasDelRango('18:00', '19:30')).toBe(1.5);
  });

  it('no deja cruzar lo trabajado ese día', () => {
    const sin =
      'Solo puedes registrar horas extra en un día que ya tenga Entrada y Salida marcadas.';
    expect(errorCruceConJornada('18:00', '19:00', null, '2026-02-02 17:00:00', sin)).toBe(sin);
    expect(
      errorCruceConJornada('16:00', '19:00', '2026-02-02 08:00:00', '2026-02-02 17:00:00', sin),
    ).toBe('El rango indicado se cruza con tu horario trabajado ese día (08:00 - 17:00).');
    expect(
      errorCruceConJornada('17:00', '19:00', '2026-02-02 08:00:00', '2026-02-02 17:00:00', sin),
    ).toBeNull();
  });

  it('salida tardía desde la hora pactada, recortada o anulada por las horas manuales', () => {
    const motivo = 'Salida tarde: 90 min después de la hora pactada (17:00)';
    expect(salidaTardia('2026-02-02 18:30:00', motivo, [])).toEqual({
      fecha: '2026-02-02',
      horaDesde: '17:00',
      horaHasta: '18:30',
      motivoAlerta: motivo,
    });
    expect(
      salidaTardia('2026-02-02 18:30:00', motivo, [
        { fecha: '2026-02-02', inicio: '08:00:00', fin: '17:45:00' },
      ])?.horaDesde,
    ).toBe('17:45');
    expect(
      salidaTardia('2026-02-02 18:30:00', motivo, [
        { fecha: '2026-02-02', inicio: '08:00:00', fin: '19:00:00' },
      ]),
    ).toBeNull();
    // Horas manuales de la noche anterior que cruzan la medianoche.
    expect(
      salidaTardia(
        '2026-02-03 07:00:00',
        'Salida tarde: 60 min después de la hora pactada (06:00)',
        [{ fecha: '2026-02-02', inicio: '22:00:00', fin: '06:30:00' }],
      )?.horaDesde,
    ).toBe('06:30');
    expect(salidaTardia('2026-02-02 18:30:00', 'Sin hora', [])).toBeNull();
  });

  it('guarda la actividad escapada y con saltos', () => {
    expect(actividadAHtml(' Conteo <bodega> & cierre\nSegunda línea ')).toBe(
      'Conteo &lt;bodega&gt; &amp; cierre<br>Segunda línea',
    );
  });
});
