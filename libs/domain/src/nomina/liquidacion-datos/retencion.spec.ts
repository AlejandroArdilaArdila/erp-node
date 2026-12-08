import { Decimal } from '@erp/shared';
import {
  anioMesIngreso,
  datosRetencion,
  diasLicenciaPeriodo,
  type EntradaRetencion,
  type PerfilRetencion,
  semestralDelPeriodo,
  ventanaLicencias,
} from './retencion.js';

const D = (v: string) => Decimal.desdeTexto(v);
const e: EntradaRetencion = {
  salarioPeriodo: D('3000000'),
  porcentaje: D('4'),
  tipoContrato: 0,
  metodo: '1',
  salud: D('120000'),
  pension: D('120000'),
  fondoSolidaridad: D('0'),
  mes: 7,
  anio: 2026,
  inicio: '2026-07-01',
};
const perfil: PerfilRetencion = {
  metodo: 1,
  porcentaje: '0',
  tipoContrato: 1,
  tarifaConcepto: null,
  fechaIngreso: '2020-03-01',
  dependientes: '1',
  interesesVivienda: '500000.75',
  medicinaPrepagada: null,
};
const sumas = (v: string) => ({
  devengado: D(v),
  salud: D('100.9'),
  pension: D('200'),
  fondo: D('0'),
});

describe('Retención en la fuente: datos del asistente (getPayrollByMonth)', () => {
  it('procedimiento 1, empleado: solo el período', () => {
    expect(
      datosRetencion({
        e,
        perfil,
        anteriores: null,
        semestrales: null,
        semestral: null,
        diasLicencia: 2,
      }),
    ).toEqual({
      withholdingmethod: '1',
      biannual: false,
      allsalaries: '3000000',
      allhealth: '120000',
      allpension: '120000',
      allSolidarityFundBiannual: '0',
      diasLicencia: 2,
    });
  });

  it('procedimiento 1, contrato de servicios: tarifa del concepto o 4 % a centavos', () => {
    const servicios = { ...perfil, tipoContrato: 106 };
    const sinConcepto = datosRetencion({
      e: { ...e, porcentaje: D('10') },
      perfil: servicios,
      anteriores: null,
      semestrales: null,
      semestral: null,
      diasLicencia: 0,
    });
    // allsalaries = 10 % del período; wholeValue = 4 % de eso
    expect(sinConcepto).toMatchObject({
      allsalaries: '300000',
      wholeValue: '12000',
      tipo_contrato: 106,
    });
    // Corrige Dolibarr: la tarifa 3.5 no se trunca a 3
    const conConcepto = datosRetencion({
      e: { ...e, porcentaje: D('100') },
      perfil: { ...servicios, tarifaConcepto: '3.5' },
      anteriores: null,
      semestrales: null,
      semestral: null,
      diasLicencia: 0,
    });
    expect(conConcepto.wholeValue).toBe('105000');
  });

  it('procedimiento 2: acumula lo liquidado en el año antes del período', () => {
    const r = datosRetencion({
      e,
      perfil: { ...perfil, metodo: 2, porcentaje: '12.5' },
      anteriores: sumas('18000000.9'),
      semestrales: null,
      semestral: null,
      diasLicencia: 0,
    });
    expect(r).toMatchObject({
      allsalaries: '21000000',
      allhealth: '120100',
      allpension: '120200',
      withholdingpercent: '12.5',
    });
  });

  it('junio y diciembre: acumulados semestrales y deducciones del empleado', () => {
    expect(semestralDelPeriodo(6, 2026, '2020-03-01')).toEqual({ meses: 6, desde: '2026-01-01' });
    expect(semestralDelPeriodo(12, 2026, '2020-03-01')).toEqual({ meses: 13, desde: '2026-01-01' });
    // Ingresó en marzo del mismo año: en diciembre, desde junio
    expect(semestralDelPeriodo(12, 2026, '2026-03-01')).toEqual({ meses: 6, desde: '2026-06-01' });
    expect(semestralDelPeriodo(6, 2026, '2026-03-01')).toBeNull();
    expect(semestralDelPeriodo(7, 2026, '2020-03-01')).toBeNull();
    expect(anioMesIngreso(null)).toBe(197001);
    const r = datosRetencion({
      e: { ...e, mes: 6 },
      perfil,
      anteriores: null,
      semestrales: sumas('15000000'),
      semestral: { meses: 6 },
      diasLicencia: 0,
    });
    expect(r).toMatchObject({
      biannual: true,
      monthsQty: 6,
      allsalariesBiannual: '18000000',
      allhealthBiannual: '120100',
      dependantsDeductions: '1',
      housingDeductions: '500000',
      prepaidDeductions: '0',
    });
  });

  it('días de licencia del período y ventana de búsqueda con el mes en dos dígitos', () => {
    expect(ventanaLicencias(2026, 6, '2')).toEqual(['2026-06-15', '2026-06-30']);
    expect(ventanaLicencias(2026, 6, '4')).toEqual(['2026-06-23', '2026-06-30']);
    expect(ventanaLicencias(2026, 11, '1')).toEqual(['2026-11-01', '2026-11-30']);
    expect(
      diasLicenciaPeriodo(
        [
          // dentro del período: 3 días
          { ida: '2026-07-05 00:00:00', vuelta: '2026-07-08 00:00:00' },
          // empieza en el período y termina después: hasta el fin
          { ida: '2026-07-13 00:00:00', vuelta: '2026-07-20 00:00:00' },
          // empezó antes y termina en el período
          { ida: '2026-06-28 00:00:00', vuelta: '2026-07-02 00:00:00' },
        ],
        '2026-07-01',
        '2026-07-15',
      ),
    ).toBe(3 + 2 + 1);
  });
});
