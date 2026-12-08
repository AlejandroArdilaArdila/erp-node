import { Festivos } from './calendario.js';
import { diasHabiles, reglaDiaLaborable } from './jornada-laboral.js';

// 2026-12-08 (martes) y 2026-12-25 son festivos
const FESTIVOS = new Festivos(
  new Map([
    ['2026-12-08', 'Inmaculada Concepción'],
    ['2026-12-25', 'Navidad'],
  ]),
);
const DEFECTO = reglaDiaLaborable(null, FESTIVOS);
// Julio de 2026: festivo el 20 (Independencia)
const JULIO = new Festivos(new Map([['2026-07-20', 'Día de la Independencia']]));

describe('Nómina: días laborables según la jornada', () => {
  it('regla de día laborable según la jornada (_reglaDiaLaborable)', () => {
    expect(DEFECTO('2026-12-05')).toBe(true); // sábado
    expect(DEFECTO('2026-12-06')).toBe(false); // domingo
    expect(DEFECTO('2026-12-08')).toBe(false); // festivo
    const lv = reglaDiaLaborable(
      { semanaHabil: 2, diaDescanso: null, esRotativo: false },
      FESTIVOS,
    );
    expect(lv('2026-12-05')).toBe(false);
    const todos = reglaDiaLaborable(
      { semanaHabil: 4, diaDescanso: null, esRotativo: false },
      FESTIVOS,
    );
    expect(todos('2026-12-06')).toBe(true);
    expect(todos('2026-12-08')).toBe(true);
    const conFestivos = reglaDiaLaborable(
      { semanaHabil: 5, diaDescanso: null, esRotativo: false },
      FESTIVOS,
    );
    expect(conFestivos('2026-12-06')).toBe(true);
    expect(conFestivos('2026-12-08')).toBe(false);
    const descansoMiercoles = reglaDiaLaborable(
      { semanaHabil: 3, diaDescanso: 3, esRotativo: false },
      FESTIVOS,
    );
    expect(descansoMiercoles('2026-12-02')).toBe(false);
    expect(descansoMiercoles('2026-12-06')).toBe(true);
    // Sin jornada configurada: la regla por defecto
    const sin = reglaDiaLaborable(
      { semanaHabil: null, diaDescanso: null, esRotativo: false },
      FESTIVOS,
    );
    expect(sin('2026-12-06')).toBe(false);
    // Rotativo: manda su turno del día; sin turno, la jornada
    const rot = reglaDiaLaborable(
      { semanaHabil: null, diaDescanso: null, esRotativo: true },
      FESTIVOS,
      new Map([
        ['2026-12-06', true],
        ['2026-12-07', false],
      ]),
    );
    expect(rot('2026-12-06')).toBe(true);
    expect(rot('2026-12-07')).toBe(false);
    expect(rot('2026-12-09')).toBe(true);
  });

  it('descanso según la semana hábil (esDiaDescansoJornada de empleados.class.php)', () => {
    const descanso = (semanaHabil: number, diaDescanso: number | null, f: string) =>
      !reglaDiaLaborable({ semanaHabil, diaDescanso, esRotativo: false }, JULIO)(f);
    // 2026-07-05 domingo, 07-04 sábado, 07-01 miércoles, 07-20 lunes festivo
    // 1 = L-S: domingo y festivo
    expect(descanso(1, null, '2026-07-05')).toBe(true);
    expect(descanso(1, null, '2026-07-04')).toBe(false);
    expect(descanso(1, null, '2026-07-20')).toBe(true);
    // 2 = L-V: también sábado
    expect(descanso(2, null, '2026-07-04')).toBe(true);
    // 3 = L-D con descanso fijo: solo ese día (y festivos)
    expect(descanso(3, 2, '2026-07-05')).toBe(false);
    expect(descanso(3, 3, '2026-07-01')).toBe(true);
    // 3 sin día fijo cae al domingo
    expect(descanso(3, null, '2026-07-05')).toBe(true);
    // 4 = completa sin festivos: nunca; 5 = completa con festivos: solo festivos
    expect(descanso(4, null, '2026-07-20')).toBe(false);
    expect(descanso(5, null, '2026-07-05')).toBe(false);
    expect(descanso(5, null, '2026-07-20')).toBe(true);
  });

  it('días hábiles por defecto (countBusinessDaysInRange)', () => {
    // 1 al 7 de diciembre de 2026: sin el domingo 6
    expect(diasHabiles('2026-12-01', '2026-12-07', FESTIVOS)).toBe(6);
    // 7 al 9: sin el festivo del 8
    expect(diasHabiles('2026-12-07', '2026-12-09', FESTIVOS)).toBe(2);
  });
});
