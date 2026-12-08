import { Festivos } from '../comun/calendario.js';
import { semestreDe, type VacacionPeriodo, vacacionesPeriodo } from './dias-periodo.js';

// Julio de 2026: el 1 es miércoles; festivo el 20 (Independencia)
const festivos = new Festivos(new Map([['2026-07-20', 'Día de la Independencia']]));

describe('Días del período de nómina (empleados.class.php)', () => {
  const vac = (o: Partial<VacacionPeriodo>): VacacionPeriodo => ({
    id: 7,
    idUsuario: 3,
    inicio: '2026-07-13',
    fin: '2026-07-24',
    trabajadas: false,
    valor: '800000',
    dias: '10.00',
    semanaHabil: 2,
    diaDescanso: null,
    esRotativo: false,
    ...o,
  });

  it('vacaciones disfrutadas: días calendario y hábiles sin festivos ni licencia (getVacations)', () => {
    const r = vacacionesPeriodo({
      inicio: '2026-07-16',
      fin: '2026-07-31',
      vacaciones: [vac({})],
      anticipos: new Map(),
      diasLicencia: new Map([[3, new Set(['2026-07-23'])]]),
      turnos: new Map(),
      festivos,
    });
    // 16..24 = 9 días, menos el 23 (licencia) = 8 calendario; hábiles L-V sin el 20 festivo:
    // 16, 17, 21, 22, 24 = 5
    expect(r[3]).toMatchObject({
      dias: 8,
      dias_habiles: 5,
      valor_vacaciones_trabajadas: '0',
      dias_habiles_anticipados: 0,
      fechas: { fecha_inicio: '2026-07-16', fecha_fin: '2026-07-24', vacaciones_trabajadas: 0 },
    });
    expect(r[3].detalle).toEqual([
      {
        fk_vacacion: 7,
        ref: 'VAC-00007',
        trabajadas: 0,
        anticipada: 0,
        fk_egreso: null,
        desde: '2026-07-16',
        hasta: '2026-07-24',
        dias_habiles_periodo: 5,
        dias_vacacion: 10,
        valor_trabajadas: '0',
      },
    ]);
  });

  it('vacaciones solapadas no cuentan dos veces; anticipadas se descuentan sin pagar', () => {
    const r = vacacionesPeriodo({
      inicio: '2026-07-16',
      fin: '2026-07-31',
      vacaciones: [vac({}), vac({ id: 8, inicio: '2026-07-22', fin: '2026-07-27' })],
      anticipos: new Map([[8, { idEgreso: 44, pagoDescansos: true }]]),
      diasLicencia: new Map(),
      turnos: new Map(),
      festivos,
    });
    // 16..27 = 12 calendario; hábiles: 16,17,21,22,23,24,27 = 7
    expect(r[3].dias).toBe(12);
    expect(r[3].dias_habiles).toBe(7);
    // anticipada (22..27): hábiles 22,23,24,27; descansos 25,26
    expect(r[3].dias_habiles_anticipados).toBe(4);
    expect(r[3].dias_descanso_anticipados).toBe(2);
    expect(r[3].detalle[1]).toMatchObject({ anticipada: 1, fk_egreso: 44 });
  });

  it('vacaciones trabajadas: el valor solo en el período donde inician y sin anticipo', () => {
    const base = {
      fin: '2026-07-31',
      diasLicencia: new Map<number, Set<string>>(),
      turnos: new Map(),
      festivos,
    };
    const t = vac({ trabajadas: true, inicio: '2026-07-20', fin: '2026-08-05', dias: '15.5' });
    const aqui = vacacionesPeriodo({
      ...base,
      inicio: '2026-07-16',
      vacaciones: [t],
      anticipos: new Map(),
    });
    expect(aqui[3]).toMatchObject({
      dias: 0,
      dias_habiles: 0,
      valor_vacaciones_trabajadas: '800000',
      dias_vacaciones_trabajadas: 15,
      fechas: { vacaciones_trabajadas: 1, valor_vacaciones: '800000' },
    });
    const antes = vacacionesPeriodo({
      ...base,
      inicio: '2026-07-21',
      vacaciones: [t],
      anticipos: new Map(),
    });
    expect(antes[3].valor_vacaciones_trabajadas).toBe('0');
    expect(antes[3].detalle[0]).toMatchObject({ dias_vacacion: 0, valor_trabajadas: '0' });
    const anticipada = vacacionesPeriodo({
      ...base,
      inicio: '2026-07-16',
      vacaciones: [t],
      anticipos: new Map([[7, { idEgreso: 1, pagoDescansos: false }]]),
    });
    expect(anticipada[3].valor_vacaciones_trabajadas).toBe('0');
    expect(anticipada[3].detalle[0]).toMatchObject({ anticipada: 1, valor_trabajadas: '800000' });
  });

  it('semestre de una fecha', () => {
    expect(semestreDe('2026-06-30')).toBe(1);
    expect(semestreDe('2026-07-01')).toBe(2);
  });
});
