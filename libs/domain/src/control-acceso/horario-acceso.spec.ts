import { estadoHorario, revisarFranjasUsuario } from './horario-acceso.js';

// Jueves 10 de diciembre de 2026 (getDay() = 4), hora local.
const jueves = (h: number, m = 0) => new Date(2026, 11, 10, h, m, 0);
const LV = [1, 2, 3, 4, 5].flatMap((dia) => [
  { dia, inicio: '08:00', fin: '12:00' },
  { dia, inicio: '14:00', fin: '18:00' },
]);

describe('horario de acceso: estado ahora', () => {
  it('dentro de una franja dice cuándo termina', () => {
    const e = estadoHorario(LV, jueves(9, 30));
    expect(e.dentro).toBe(true);
    expect(e.termina).toEqual(jueves(12));
    expect(estadoHorario(LV, jueves(8)).dentro).toBe(true);
    expect(estadoHorario(LV, jueves(12)).dentro).toBe(false);
  });

  it('fuera de horario da la próxima ventana, hoy o en otro día', () => {
    expect(estadoHorario(LV, jueves(12, 30)).proxima).toEqual({
      dia: 'Jueves',
      inicio: '14:00',
      fin: '18:00',
      enDias: 0,
    });
    expect(estadoHorario(LV, jueves(19)).proxima).toMatchObject({ dia: 'Viernes', enDias: 1 });
    const sabado = new Date(2026, 11, 12, 10, 0, 0);
    expect(estadoHorario(LV, sabado).proxima).toMatchObject({ dia: 'Lunes', enDias: 2 });
    expect(estadoHorario([], jueves(9))).toEqual({ dentro: false, termina: null, proxima: null });
  });

  it('encadena las medianoches: acceso 24 horas no termina cada noche', () => {
    const h24 = [0, 1, 2, 3, 4, 5, 6].map((dia) => ({ dia, inicio: '00:00', fin: '24:00' }));
    const e = estadoHorario(h24, jueves(23, 59));
    expect(e.dentro).toBe(true);
    // Seis encadenados: termina el jueves siguiente a medianoche.
    expect(e.termina).toEqual(new Date(2026, 11, 17, 0, 0, 0));
    const turnoNoche = [
      { dia: 4, inicio: '22:00', fin: '24:00' },
      { dia: 5, inicio: '00:00', fin: '06:00' },
    ];
    expect(estadoHorario(turnoNoche, jueves(23)).termina).toEqual(new Date(2026, 11, 11, 6, 0, 0));
  });
});

describe('horario de acceso: franjas propias', () => {
  it('ordena y acepta franjas que no se cruzan, hasta medianoche', () => {
    expect(
      revisarFranjasUsuario({
        dias: [5, 1],
        franjas: [
          { inicio: '14:00', fin: '24:00' },
          { inicio: '08:00', fin: '12:00' },
        ],
      }),
    ).toEqual({
      ok: true,
      dias: [1, 5],
      franjas: [
        { inicio: '08:00', fin: '12:00' },
        { inicio: '14:00', fin: '24:00' },
      ],
    });
  });

  it('corrige el ERP clásico: rechaza franjas encimadas o al revés', () => {
    expect(
      revisarFranjasUsuario({
        dias: [1],
        franjas: [
          { inicio: '08:00', fin: '13:00' },
          { inicio: '12:00', fin: '18:00' },
        ],
      }),
    ).toMatchObject({ ok: false, error: expect.stringContaining('se cruzan') as string });
    expect(
      revisarFranjasUsuario({ dias: [1], franjas: [{ inicio: '18:00', fin: '08:00' }] }),
    ).toMatchObject({
      ok: false,
    });
    expect(revisarFranjasUsuario({ dias: [1], franjas: [] })).toMatchObject({ ok: false });
    expect(
      revisarFranjasUsuario({ dias: [8], franjas: [{ inicio: '08:00', fin: '09:00' }] }),
    ).toMatchObject({
      ok: false,
    });
  });
});
