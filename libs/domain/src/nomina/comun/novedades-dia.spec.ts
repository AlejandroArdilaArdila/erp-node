import { Festivos } from './calendario.js';
import { desglosePeriodo, NovedadesPorDia, SIN_NOVEDADES } from './novedades-dia.js';

// Julio de 2026: el 1 es miércoles; festivo el 20 (Independencia)
const festivos = new Festivos(new Map([['2026-07-20', 'Día de la Independencia']]));
const sinNovedades = SIN_NOVEDADES;

describe('Nómina: novedades por día (getPeriodDayBreakdown)', () => {
  it('desglose día a día con la prioridad de las novedades (getPeriodDayBreakdown)', () => {
    const r = desglosePeriodo({
      usuarios: [3, 4],
      inicio: '2026-07-16',
      fin: '2026-07-31',
      jornadas: new Map([[3, { semanaHabil: 2, diaDescanso: null, esRotativo: false }]]),
      turnos: new Map(),
      festivos,
      novedades: {
        // inasistencia del 16 al 17 (regresa el 18), remunerada: permiso
        inasistencias: [
          {
            idUsuario: 3,
            inicio: '2026-07-16',
            fin: '2026-07-18',
            remunerado: true,
            suspendido: false,
          },
        ],
        // incapacidad que empezó antes del período, regresa el 22
        incapacidades: [{ idUsuario: 3, inicio: '2026-07-10', fin: '2026-07-22' }],
        // vacaciones del 27 al 30 (inclusive); la licencia del 29 las suspende
        vacaciones: [{ idUsuario: 3, inicio: '2026-07-27', fin: '2026-07-30', trabajadas: false }],
        licencias: [{ idUsuario: 3, inicio: '2026-07-29', fin: '2026-07-30' }],
      },
    });
    const u = r[3];
    expect(Object.keys(u)).toHaveLength(16);
    expect(u['2026-07-16']).toBe('incapacidad');
    expect(u['2026-07-21']).toBe('incapacidad');
    expect(u['2026-07-22']).toBe('trabajado');
    expect(u['2026-07-25']).toBe('descanso'); // sábado en L-V
    expect(u['2026-07-27']).toBe('vacaciones');
    expect(u['2026-07-29']).toBe('licencia');
    expect(u['2026-07-30']).toBe('vacaciones');
    expect(u['2026-07-31']).toBe('trabajado');
    // Sin jornada: L-S; el 20 es festivo y el sábado se trabaja
    expect(r[4]['2026-07-20']).toBe('descanso');
    expect(r[4]['2026-07-25']).toBe('trabajado');
  });

  it('rotativo: el turno manda; sin turno ese día, la jornada', () => {
    const r = desglosePeriodo({
      usuarios: [5],
      inicio: '2026-07-04',
      fin: '2026-07-06',
      jornadas: new Map([[5, { semanaHabil: 1, diaDescanso: null, esRotativo: true }]]),
      turnos: new Map([
        [
          5,
          new Map([
            ['2026-07-04', false],
            ['2026-07-05', true],
          ]),
        ],
      ]),
      festivos,
      novedades: sinNovedades,
    });
    expect(r[5]).toEqual({
      '2026-07-04': 'descanso',
      '2026-07-05': 'trabajado',
      '2026-07-06': 'trabajado',
    });
  });

  it('inasistencia no remunerada o suspendida y vacaciones trabajadas', () => {
    const r = desglosePeriodo({
      usuarios: [3],
      inicio: '2026-07-01',
      fin: '2026-07-03',
      jornadas: new Map(),
      turnos: new Map(),
      festivos,
      novedades: {
        ...sinNovedades,
        inasistencias: [
          {
            idUsuario: 3,
            inicio: '2026-07-01',
            fin: '2026-07-02',
            remunerado: true,
            suspendido: true,
          },
          // de otro empleado: se ignora
          {
            idUsuario: 9,
            inicio: '2026-07-01',
            fin: '2026-07-04',
            remunerado: false,
            suspendido: false,
          },
        ],
        vacaciones: [{ idUsuario: 3, inicio: '2026-07-03', fin: '2026-07-10', trabajadas: true }],
      },
    });
    expect(r).toEqual({
      3: {
        '2026-07-01': 'inasistencia',
        '2026-07-02': 'trabajado',
        '2026-07-03': 'vacaciones_trabajadas',
      },
    });
  });

  it('qué novedades hacen que un día no se trabaje', () => {
    const n = new NovedadesPorDia(
      {
        ...sinNovedades,
        vacaciones: [{ idUsuario: 1, inicio: '2026-07-01', fin: '2026-07-01', trabajadas: true }],
        incapacidades: [{ idUsuario: 1, inicio: '2026-07-02', fin: '2026-07-03' }],
      },
      '2026-07-01',
      '2026-07-31',
    );
    expect(n.noTrabajado(1, '2026-07-01')).toBe(false);
    expect(n.noTrabajado(1, '2026-07-02')).toBe(true);
    expect(n.novedad(1, '2026-07-03')).toBeNull();
  });
});
