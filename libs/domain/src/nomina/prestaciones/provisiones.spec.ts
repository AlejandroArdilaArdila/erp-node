import { Decimal } from '@erp/shared';
import {
  descuentosEmpleado,
  exoneradoParafiscales,
  normalizarTasa,
  tasaFondoSolidaridad,
  TASAS_LEGALES,
} from './aportes.js';
import { indemnizacionDespido } from './indemnizacion.js';
import {
  cajaLiquidacionContrato,
  cruceProvision,
  type FilaProvision,
  provisionFila,
  provisionMes,
  TASAS_PROVISION_DEFECTO,
  tasasAportesEmpresa,
} from './provisiones.js';

const $ = (v: string | number) => Decimal.desdeTexto(String(v));
const s = (v: Decimal) => v.toString();
const SMMLV = $('1423500');

const fila = (sobre: Partial<FilaProvision> = {}): FilaProvision => ({
  totalDevengado: $('2162000'),
  auxilioTransporte: $('162000'),
  primaPagada: $('0'),
  vacacionesPagadas: $('0'),
  vacacionesCompensadas: $('0'),
  interesesPagados: $('0'),
  incapacidades: $('0'),
  arl: $('10440'),
  pensionado: false,
  salarioMensual: $('2000000'),
  ...sobre,
});
const aportes = { tasas: tasasAportesEmpresa({}), empresaExonerada: true, smmlv: SMMLV };

describe('Prestaciones: aportes', () => {
  it('normaliza las tasas configuradas como NominaContable::tasaAporteEmpresa', () => {
    expect(s(normalizarTasa('8.5', TASAS_LEGALES.SALUD_EMPRESA))).toBe('0.085');
    expect(s(normalizarTasa(0.085, TASAS_LEGALES.SALUD_EMPRESA))).toBe('0.085');
    expect(s(normalizarTasa('0.85', TASAS_LEGALES.SALUD_EMPRESA))).toBe('0.085'); // absurda
    expect(s(normalizarTasa('0', TASAS_LEGALES.SENA))).toBe('0.02');
    expect(s(normalizarTasa('0,02', TASAS_LEGALES.SENA))).toBe('0.02');
    expect(s(normalizarTasa('abc', TASAS_LEGALES.ICBF))).toBe('0.03');
    expect(s(normalizarTasa(null, TASAS_LEGALES.ICBF))).toBe('0.03');
  });

  it('fondo de solidaridad por tramos de SMMLV', () => {
    const veces = (n: number) => SMMLV.multiplicar($(n));
    expect(s(tasaFondoSolidaridad($('5693999'), SMMLV))).toBe('0');
    expect(s(tasaFondoSolidaridad(veces(4), SMMLV))).toBe('0.01');
    expect(s(tasaFondoSolidaridad(veces(16), SMMLV))).toBe('0.012');
    expect(s(tasaFondoSolidaridad(veces(18.5), SMMLV))).toBe('0.016');
    expect(s(tasaFondoSolidaridad(veces(25), SMMLV))).toBe('0.02');
  });

  it('descuentos al empleado', () => {
    const base = { base: $('2000000'), salarioMensual: $('2000000'), smmlv: SMMLV };
    expect(descuentosEmpleado(base)).toEqual({
      salud: $('80000'),
      pension: $('80000'),
      fondoSolidaridad: $('0'),
    });
    expect(s(descuentosEmpleado({ ...base, salarioMensual: $('6000000') }).fondoSolidaridad)).toBe(
      '20000',
    );
    expect(s(descuentosEmpleado({ ...base, tipoContrato: 106 }).salud)).toBe('0');
    // Corrige Dolibarr: el aprendiz (107) no aporta salud ni pensión
    expect(descuentosEmpleado({ ...base, tipoContrato: 107 })).toEqual({
      salud: $('0'),
      pension: $('0'),
      fondoSolidaridad: $('0'),
    });
    expect(descuentosEmpleado({ ...base, pensionado: true })).toEqual({
      salud: $('0'),
      pension: $('0'),
      fondoSolidaridad: $('0'),
    });
    expect(
      s(descuentosEmpleado({ ...base, pensionado: true, pensionadoDescuentaSalud: true }).salud),
    ).toBe('80000');
  });

  it('exoneración art. 114-1: empresa exonerada y menos de 10 SMMLV', () => {
    expect(
      exoneradoParafiscales({
        empresaExonerada: true,
        salarioMensual: $('14234999'),
        smmlv: SMMLV,
      }),
    ).toBe(true);
    expect(
      exoneradoParafiscales({
        empresaExonerada: true,
        salarioMensual: $('14235000'),
        smmlv: SMMLV,
      }),
    ).toBe(false);
    expect(
      exoneradoParafiscales({ empresaExonerada: false, salarioMensual: $('1'), smmlv: SMMLV }),
    ).toBe(false);
  });
});

describe('Prestaciones: provisión por fila de nómina (NominaContable::calcularProvisionesEmpleado)', () => {
  it('mes normal con auxilio de transporte', () => {
    const p = provisionFila(fila(), TASAS_PROVISION_DEFECTO, aportes);
    expect(s(p.basePrestaciones)).toBe('2162000');
    expect(s(p.baseAportes)).toBe('2000000');
    expect(s(p.cesantias)).toBe('180095'); // 2.162.000 × 8,33 % = 180.094,6
    expect(s(p.intereses)).toBe('21611'); // 180.095 × 12 %
    expect(s(p.prima)).toBe('180095');
    expect(s(p.vacaciones)).toBe('83400'); // sin auxilio
    expect(s(p.pensionPatronal)).toBe('240000');
    expect(s(p.caja)).toBe('80000');
    expect(s(p.arl)).toBe('10440');
    expect(p.exonerado).toBe(true);
    expect(s(p.salud)).toBe('0');
    expect(p.sinExoneracion).toEqual({ salud: $('170000'), sena: $('40000'), icbf: $('60000') });
    expect(s(p.totalPrestaciones)).toBe('465201');
  });

  it('sin exoneración y pensionado', () => {
    const p = provisionFila(fila({ pensionado: true }), TASAS_PROVISION_DEFECTO, {
      ...aportes,
      empresaExonerada: false,
    });
    expect(s(p.salud)).toBe('170000');
    expect(s(p.sena)).toBe('40000');
    expect(s(p.icbf)).toBe('60000');
    expect(s(p.pensionPatronal)).toBe('0');
  });

  it('prima e intereses pagados en la fila: no se provisionan', () => {
    const p = provisionFila(
      fila({
        totalDevengado: $('3162000'),
        primaPagada: $('1000000'),
        interesesPagados: $('240000'),
      }),
      TASAS_PROVISION_DEFECTO,
      aportes,
    );
    expect(s(p.basePrestaciones)).toBe('2162000');
    expect(s(p.prima)).toBe('0');
    expect(s(p.intereses)).toBe('0');
    expect(s(p.cesantias)).toBe('180095');
  });

  it('vacaciones disfrutadas y compensadas, incapacidades', () => {
    const p = provisionFila(
      fila({
        totalDevengado: $('2862000'),
        vacacionesPagadas: $('700000'),
        vacacionesCompensadas: $('200000'),
        incapacidades: $('100000'),
      }),
      TASAS_PROVISION_DEFECTO,
      aportes,
    );
    expect(s(p.baseAportes)).toBe('2500000');
    expect(s(p.baseVacaciones)).toBe('2000000');
    expect(s(p.baseCaja)).toBe('2600000');
    expect(s(p.caja)).toBe('104000');
    expect(s(p.vacaciones)).toBe('83400');
    // Compensadas nunca más que lo pagado
    const q = provisionFila(
      fila({ vacacionesPagadas: $('100000'), vacacionesCompensadas: $('300000') }),
      TASAS_PROVISION_DEFECTO,
      aportes,
    );
    expect(s(q.vacacionesCompensadas)).toBe('100000');
    expect(s(q.vacacionesDisfrutadas)).toBe('0');
  });

  it('provisión de vacaciones nunca negativa', () => {
    const p = provisionFila(
      fila({
        totalDevengado: $('900000'),
        auxilioTransporte: $('0'),
        vacacionesPagadas: $('1000000'),
      }),
      TASAS_PROVISION_DEFECTO,
      aportes,
    );
    expect(s(p.vacaciones)).toBe('0');
  });

  it('totales del mes con una liquidación de contrato', () => {
    const p = provisionFila(fila(), TASAS_PROVISION_DEFECTO, aportes);
    const liq = {
      pensionEmpleador: $('120000'),
      arl: $('5220'),
      ibc: $('1000000'),
      incapacidades: $('0'),
      vacaciones: $('300000'),
    };
    expect(s(cajaLiquidacionContrato(liq))).toBe('52000');
    const t = provisionMes(
      [
        { provision: p, totalDevengado: $('2162000') },
        { provision: p, totalDevengado: $('2162000') },
      ],
      [liq],
    );
    expect(s(t.cesantias)).toBe('360190');
    expect(s(t.pension)).toBe('600000');
    expect(s(t.caja_compensacion)).toBe('212000');
    expect(s(t.riesgos_laborales)).toBe('26100');
    expect(s(t.total)).toBe('930402');
    expect(s(t.total_neto)).toBe('4324000');
    expect(s(provisionMes([]).total)).toBe('0');
  });

  it('cruce de lo pagado al retiro contra lo provisionado', () => {
    expect(cruceProvision($('500000'), $('400000'))).toEqual({
      pagado: $('500000'),
      provisionCancelada: $('400000'),
      gastoNoProvisionado: $('100000'),
      excesoProvision: $('0'),
    });
    expect(cruceProvision($('300000'), $('400000'))).toMatchObject({
      provisionCancelada: $('300000'),
      excesoProvision: $('100000'),
    });
  });
});

describe('Prestaciones: indemnización por despido sin justa causa', () => {
  const base = { sinJustaCausa: true, smmlv: SMMLV, ingreso: '2023-03-01', retiro: '2026-08-31' };

  it('indefinido, menos de 10 SMMLV: 30 días + 20 por año adicional proporcional', () => {
    const r = indemnizacionDespido({ ...base, tipoContrato: 104, salarioMensual: $('2000000') });
    expect(r.aplica).toBe(true);
    expect(s(r.dias)).toBe('80'); // 1.260 días: 30 + 900 × 20 / 360
    expect(s(r.valor)).toBe('5333333');
  });

  it('indefinido, 10 SMMLV o más: 20 días + 15 por año adicional', () => {
    const r = indemnizacionDespido({ ...base, tipoContrato: 104, salarioMensual: $('15000000') });
    expect(s(r.dias)).toBe('57.5');
    expect(s(r.valor)).toBe('28750000');
  });

  it('menos de un año: el primer año completo', () => {
    const r = indemnizacionDespido({
      ...base,
      ingreso: '2026-06-01',
      tipoContrato: 104,
      salarioMensual: $('2000000'),
    });
    expect(s(r.dias)).toBe('30');
  });

  it('término fijo: lo que falta del contrato; obra: mínimo 15 días', () => {
    const fijo = indemnizacionDespido({
      ...base,
      tipoContrato: 103,
      salarioMensual: $('2000000'),
      finPactado: '2026-12-31',
    });
    expect(s(fijo.dias)).toBe('120');
    expect(s(fijo.valor)).toBe('8000000');
    expect(
      indemnizacionDespido({ ...base, tipoContrato: 103, salarioMensual: $('2000000') }).aplica,
    ).toBe(false);
    expect(
      s(indemnizacionDespido({ ...base, tipoContrato: 105, salarioMensual: $('2000000') }).valor),
    ).toBe('1000000');
  });

  it('Corrige Dolibarr: prestación de servicios (106) no se indemniza; justa causa tampoco', () => {
    expect(
      indemnizacionDespido({ ...base, tipoContrato: 106, salarioMensual: $('2000000') }).aplica,
    ).toBe(false);
    expect(
      indemnizacionDespido({ ...base, tipoContrato: 109, salarioMensual: $('2000000') }).aplica,
    ).toBe(false);
    expect(
      indemnizacionDespido({
        ...base,
        sinJustaCausa: false,
        tipoContrato: 104,
        salarioMensual: $('2000000'),
      }).aplica,
    ).toBe(false);
  });
});
