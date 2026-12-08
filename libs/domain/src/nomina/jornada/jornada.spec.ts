import { configuracionSemana, diasPermitidos, eventosCalendario } from './jornada.js';

describe('Jornada: reglas (NominaJornada)', () => {
  it('días permitidos por semana hábil (getAllowedDays)', () => {
    expect(diasPermitidos(null)).toEqual([1, 2, 3, 4, 5]);
    expect(diasPermitidos({ semanaHabil: null, diaDescanso: null })).toEqual([1, 2, 3, 4, 5, 6]);
    expect(diasPermitidos({ semanaHabil: 2, diaDescanso: null })).toEqual([1, 2, 3, 4, 5]);
    expect(diasPermitidos({ semanaHabil: 3, diaDescanso: 3 })).toEqual([0, 1, 2, 4, 5, 6]);
    expect(diasPermitidos({ semanaHabil: 3, diaDescanso: null })).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(diasPermitidos({ semanaHabil: 4, diaDescanso: 2 })).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(diasPermitidos({ semanaHabil: 9, diaDescanso: null })).toEqual([1, 2, 3, 4, 5]);
  });

  it('configuración de la semana (getScheduleConfig)', () => {
    expect(configuracionSemana(null).semana_habil_label).toBe('No configurada');
    expect(configuracionSemana({ semanaHabil: 3, diaDescanso: 0 })).toEqual({
      semana_habil: 3,
      semana_habil_label: 'Lunes a Domingos (día de descanso fijo)',
      dia_descanso: 0,
      dia_descanso_label: 'Domingo',
    });
    // El día de descanso solo se nombra en la semana de lunes a domingo
    expect(configuracionSemana({ semanaHabil: 1, diaDescanso: 0 }).dia_descanso_label).toBeNull();
    expect(configuracionSemana({ semanaHabil: 8, diaDescanso: null }).semana_habil_label).toBe(
      'Desconocida',
    );
  });

  it('eventos del calendario con el almuerzo entre franjas (buildFCEvents)', () => {
    const e = eventosCalendario(
      [
        { id: 2, dia: 1, inicio: '13:00', fin: '17:00' },
        { id: 1, dia: 1, inicio: '08:00', fin: '12:00' },
        { id: 3, dia: 2, inicio: '08:00', fin: '12:00' },
      ],
      false,
    );
    expect(e).toHaveLength(4);
    expect(e[0]).toEqual({
      daysOfWeek: [1],
      startTime: '13:00',
      endTime: '17:00',
      color: '#1D9E75',
      title: '13:00 – 17:00',
      extendedProps: { rowid: 2 },
    });
    expect(e[3]).toEqual({
      daysOfWeek: [1],
      startTime: '12:00',
      endTime: '13:00',
      color: '#f57f17',
      title: 'Almuerzo 12:00 – 13:00',
      extendedProps: { esDescanso: true },
    });
    expect(
      eventosCalendario([{ id: 9, dia: 1, inicio: '08:00', fin: '12:00' }], true)[0]?.color,
    ).toBe('#185FA5');
  });
});
