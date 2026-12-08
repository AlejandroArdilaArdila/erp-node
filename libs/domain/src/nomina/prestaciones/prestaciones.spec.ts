import { Decimal } from '@erp/shared';
import {
  aplicaAuxilioTransporte,
  alcanzaSalarioIntegral,
  basePrimaCesantias,
  baseVacaciones,
  ibcSalarioIntegral,
  salarioPromedio,
} from './base-salarial.js';
import {
  cesantiasPeriodo,
  rangoAnualCesantias,
  valorCesantias,
  valorInteresesCesantias,
} from './cesantias.js';
import { primaSemestre, valorPrima } from './prima.js';
import { aPesos, dec, pisoPositivo } from './redondeo.js';
import {
  compensacionVacacionesRetiro,
  diasCausados,
  finDisfrute,
  saldoVacaciones,
  valorDescansoEnVacaciones,
  valorVacaciones,
} from './vacaciones.js';

const $ = (v: string | number) => Decimal.desdeTexto(String(v));
const s = (v: Decimal) => v.toString();
const SMMLV = $('1423500');

describe('Prestaciones: redondeo', () => {
  it('al peso con la mitad alejándose de cero; piso de positivos', () => {
    expect(s(aPesos($('2777.5')))).toBe('2778');
    expect(s(aPesos($('-2777.5')))).toBe('-2778');
    expect(s(aPesos($('2777.49')))).toBe('2777');
    expect(pisoPositivo($('24.9999'))).toBe(24);
    expect(pisoPositivo($('-3'))).toBe(0);
    expect(s(dec(0.1).sumar(dec(0.2)))).toBe('0.3');
  });
});

describe('Prestaciones: bases salariales', () => {
  it('auxilio de transporte: hasta 2 SMMLV, contrato laboral y que no viva cerca', () => {
    expect(aplicaAuxilioTransporte({ salario: $('2847000'), smmlv: SMMLV })).toBe(true);
    expect(aplicaAuxilioTransporte({ salario: $('2847001'), smmlv: SMMLV })).toBe(false);
    expect(aplicaAuxilioTransporte({ salario: SMMLV, smmlv: SMMLV, viveCerca: true })).toBe(false);
    expect(aplicaAuxilioTransporte({ salario: SMMLV, smmlv: SMMLV, tipoContrato: 106 })).toBe(
      false,
    );
    expect(aplicaAuxilioTransporte({ salario: SMMLV, smmlv: SMMLV, tipoContrato: 109 })).toBe(
      false,
    );
  });

  it('salario promedio = devengado / días × 30, sin redondear', () => {
    expect(s(salarioPromedio($('4377263'), 75) as Decimal)).toBe('1750905.2');
    expect(salarioPromedio($('100'), 0)).toBeNull();
  });

  it('base de prima y cesantías: promedio si varía, último salario si no; + auxilio', () => {
    const variable = basePrimaCesantias({
      salarioActual: $('2000000'),
      promedioDevengado: $('2150000'),
      salarioVariable: true,
      auxilioMensual: $('200000'),
    });
    expect(s(variable.base)).toBe('2350000');
    expect(variable.origen).toBe('promedio');
    const fijo = basePrimaCesantias({
      salarioActual: $('2000000'),
      promedioDevengado: $('2150000'),
      salarioVariable: false,
      variablePromedio: $('80000'),
      auxilioMensual: $('200000'),
    });
    expect(s(fijo.base)).toBe('2280000');
    expect(fijo.origen).toBe('ultimo');
    // Variable sin nóminas aún: el salario vigente
    expect(
      basePrimaCesantias({
        salarioActual: $('2000000'),
        promedioDevengado: null,
        salarioVariable: true,
        auxilioMensual: $('0'),
      }).origen,
    ).toBe('ultimo');
  });

  it('salario integral: sin prima ni cesantías, IBC 70 % con tope 25 SMMLV', () => {
    expect(alcanzaSalarioIntegral($('18505500'), SMMLV)).toBe(true);
    expect(alcanzaSalarioIntegral($('18505499'), SMMLV)).toBe(false);
    expect(
      s(
        basePrimaCesantias({
          salarioActual: $('20000000'),
          promedioDevengado: null,
          salarioVariable: false,
          auxilioMensual: $('0'),
          salarioIntegral: true,
        }).base,
      ),
    ).toBe('0');
    expect(s(ibcSalarioIntegral($('20000000'), SMMLV))).toBe('14000000');
    expect(s(ibcSalarioIntegral($('60000000'), SMMLV))).toBe('35587500');
  });

  it('base de vacaciones: sin auxilio', () => {
    expect(
      s(
        baseVacaciones({
          salarioActual: $('2000000'),
          promedioDevengado: $('2300000'),
          salarioVariable: false,
        }).base,
      ),
    ).toBe('2000000');
    expect(
      s(
        baseVacaciones({
          salarioActual: $('2000000'),
          promedioDevengado: $('2300000'),
          salarioVariable: true,
        }).base,
      ),
    ).toBe('2300000');
  });
});

describe('Prestaciones: prima de servicios', () => {
  const base = $('2000000');

  it('semestre completo: medio salario', () => {
    const p = primaSemestre({ anio: 2026, semestre: 1, ingreso: '2020-05-04', base });
    expect(p).toMatchObject({ inicio: '2026-01-01', corte: '2026-06-30', dias: 180 });
    expect(s(p.valor)).toBe('1000000');
  });

  it('ingreso a mitad del semestre', () => {
    const p = primaSemestre({ anio: 2026, semestre: 1, ingreso: '2026-03-16', base });
    expect(p.dias).toBe(105);
    expect(s(p.valor)).toBe('583333'); // 2.000.000 × 105 / 360 = 583.333,33
  });

  it('retiro a mitad de semestre, con novedades y anticipo', () => {
    const p = primaSemestre({
      anio: 2026,
      semestre: 1,
      ingreso: '2019-01-01',
      base,
      corte: '2026-04-20',
      novedades: [
        { tipo: 'licencia_no_remunerada', desde: '2026-02-10', hasta: '2026-02-14' },
        { tipo: 'suspension', desde: '2026-05-01', hasta: '2026-05-05' }, // después del retiro
      ],
      anticipado: $('300000'),
    });
    expect(p).toMatchObject({ corte: '2026-04-20', dias360: 110, dias: 105 });
    expect(s(p.valor)).toBe('583333');
    expect(s(p.saldo)).toBe('283333');
    // Anticipo mayor que la prima: saldo 0
    expect(
      s(
        primaSemestre({
          anio: 2026,
          semestre: 1,
          ingreso: '2019-01-01',
          base,
          corte: '2026-01-10',
          anticipado: $('900000'),
        }).saldo,
      ),
    ).toBe('0');
  });

  it('segundo semestre con día 31 y corte posterior al semestre', () => {
    const p = primaSemestre({
      anio: 2026,
      semestre: 2,
      ingreso: '2026-08-31',
      base,
      corte: '2027-03-01',
    });
    expect(p).toMatchObject({ inicio: '2026-08-31', corte: '2026-12-31', dias: 121 });
    expect(s(p.valor)).toBe('672222');
  });

  it('redondeo del valor final, multiplicando antes de dividir', () => {
    expect(s(valorPrima($('540'), 1))).toBe('2'); // 1,5 → 2
    expect(s(valorPrima($('1000001'), 1))).toBe('2778');
    expect(s(valorPrima(base, 0))).toBe('0');
  });
});

describe('Prestaciones: cesantías e intereses', () => {
  const base = $('2000000');

  it('año completo: un salario y 12 % de intereses', () => {
    const c = cesantiasPeriodo({ ingreso: '2018-01-01', ...rangoAnualCesantias(2026), base });
    expect(c.dias).toBe(360);
    expect(s(c.cesantias)).toBe('2000000');
    expect(s(c.intereses)).toBe('240000');
  });

  it('retiro a mitad de año: intereses proporcionales sobre las cesantías redondeadas', () => {
    const c = cesantiasPeriodo({
      ingreso: '2018-01-01',
      ...rangoAnualCesantias(2026, '2026-04-20'),
      base,
    });
    expect(c.dias).toBe(110);
    expect(s(c.cesantias)).toBe('611111');
    // 611.111 × 110 × 0,12 / 360 = 22.407,40
    expect(s(c.intereses)).toBe('22407');
  });

  it('Corrige Dolibarr: retiro el 29 de febrero de un bisiesto cuenta 60 días (no 59)', () => {
    const c = cesantiasPeriodo({
      ingreso: '2020-01-01',
      ...rangoAnualCesantias(2028, '2028-02-29'),
      base,
    });
    expect(c.dias).toBe(60);
    expect(s(c.cesantias)).toBe('333333');
  });

  it('Corrige Dolibarr: las licencias no remuneradas también descuentan cesantías', () => {
    const c = cesantiasPeriodo({
      ingreso: '2018-01-01',
      ...rangoAnualCesantias(2026),
      base,
      novedades: [
        { tipo: 'licencia_no_remunerada', desde: '2026-09-01', hasta: '2026-09-10' },
        // Empieza antes del período: el PHP la ignoraba (fecha_inicio > desde)
        { tipo: 'inasistencia_no_remunerada', desde: '2025-12-30', hasta: '2026-01-02' },
      ],
    });
    expect(c.noComputables.total).toBe(12);
    expect(c.dias).toBe(348);
    expect(s(c.cesantias)).toBe('1933333');
  });

  it('intereses: tasa configurable, cero sin cesantías o sin días', () => {
    expect(s(valorInteresesCesantias($('1000000'), 180, dec('0.12')))).toBe('60000');
    expect(s(valorInteresesCesantias($('0'), 180))).toBe('0');
    expect(s(valorCesantias(base, -3))).toBe('0');
  });

  it('salario integral: base 0, sin cesantías', () => {
    const c = cesantiasPeriodo({
      ingreso: '2018-01-01',
      ...rangoAnualCesantias(2026),
      base: $('0'),
    });
    expect(s(c.cesantias)).toBe('0');
    expect(s(c.intereses)).toBe('0');
  });
});

describe('Prestaciones: vacaciones', () => {
  it('15 días hábiles por año de 360 días', () => {
    expect(s(diasCausados(360))).toBe('15');
    expect(s(diasCausados(180))).toBe('7.5');
    expect(s(diasCausados(75))).toBe('3.125');
    expect(s(diasCausados(0))).toBe('0');
  });

  it('Corrige Dolibarr: días 360 y no calendario (7 años = 105 días, el PHP daba 106)', () => {
    const r = saldoVacaciones({ fechaBase: '2020-01-01', corte: '2026-12-31', tomados: 0 });
    expect(r.diasTrabajados).toBe(2520);
    expect(s(r.causados)).toBe('105');
  });

  it('saldo con decimales y enteros para programar el disfrute', () => {
    const r = saldoVacaciones({ fechaBase: '2024-01-01', corte: '2026-12-08', tomados: 20 });
    expect(r.diasTrabajados).toBe(1058);
    expect(s(r.pendientes)).toBe('24.08333333');
    expect(r.pendientesEnteros).toBe(24);
    // Más tomados que causados: 0
    expect(
      s(saldoVacaciones({ fechaBase: '2026-01-01', corte: '2026-03-30', tomados: 10 }).pendientes),
    ).toBe('0');
  });

  it('Corrige Dolibarr: las suspensiones no causan vacaciones', () => {
    const r = saldoVacaciones({
      fechaBase: '2025-01-01',
      corte: '2025-12-31',
      tomados: 0,
      novedades: [{ tipo: 'suspension', desde: '2025-06-01', hasta: '2025-06-24' }],
    });
    expect(r.diasTrabajados).toBe(336);
    expect(s(r.causados)).toBe('14');
  });

  it('valor de los días hábiles y del descanso dentro del disfrute', () => {
    expect(s(valorVacaciones($('2000000'), 15))).toBe('1000000');
    expect(s(valorVacaciones($('1423500'), 15))).toBe('711750');
    expect(s(valorVacaciones($('1423500'), $('0')))).toBe('0');
    expect(s(valorDescansoEnVacaciones($('1423500'), 3))).toBe('142350');
  });

  it('compensación al retiro: el ejemplo de js/vacaciones/Vacaciones.md (1.459.088 × 75 / 720)', () => {
    expect(
      s(compensacionVacacionesRetiro({ base: $('1459088'), pendientes: diasCausados(75) })),
    ).toBe('151988');
    expect(
      s(
        compensacionVacacionesRetiro({
          base: $('1459088'),
          pendientes: diasCausados(75),
          pagadasEnNomina: $('200000'),
        }),
      ),
    ).toBe('0');
  });

  it('fin del disfrute saltando fines de semana y festivos', () => {
    const festivos = new Set(['2026-12-25', '2027-01-01', '2027-01-11']);
    const esHabil = (f: string) => {
      const dow = new Date(`${f}T00:00:00Z`).getUTCDay();
      return dow >= 1 && dow <= 5 && !festivos.has(f);
    };
    expect(finDisfrute({ inicio: '2026-12-21', diasHabiles: 15, esHabil })).toEqual({
      ultimoDia: '2027-01-13',
      regreso: '2027-01-14',
      diasCalendario: 24,
      diasDescanso: 9,
    });
    // Último día un viernes: regresa el lunes
    expect(finDisfrute({ inicio: '2027-01-04', diasHabiles: 5, esHabil }).regreso).toBe(
      '2027-01-12',
    );
  });
});
