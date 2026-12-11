import { Decimal } from '@erp/shared';
import { configDe } from './provisiones.js';
import { auditoriaConceptos, conceptosDetalle } from './provisiones-auditoria.reglas.js';
import { totalesVacios } from './provisiones-esperado.reglas.js';
import { esperadoMes } from './provisiones-esperado.reglas.js';
import { type FilaNominaMes } from './provisiones.tipos.js';

const d = (v: string | number) => Decimal.desdeTexto(String(v));

const cfg = configDe(
  new Map([
    ['CESANTIAS', '0.0833'],
    ['INTERES', '0.12'],
    ['PRIMA', '0.0833'],
    ['VACACIONES', '0.0417'],
    ['SALUD_EMPRESA', '8.5'],
    ['SENA', '2'],
    ['ICBF', '3'],
    ['exempt_from_payment', '1'],
    ['SALARIO_MINIMO', '1300000'],
  ]),
);

function fila(sobre: Partial<FilaNominaMes> = {}): FilaNominaMes {
  return {
    idUsuario: 3,
    nombre: 'Ana Pérez',
    idLiquidacion: 10,
    totalDevengado: d(1000000),
    auxilioTransporte: d(100000),
    primaPagada: d(0),
    vacacionesPagadas: d(0),
    vacacionesCompensadas: d(0),
    interesesPagados: d(0),
    incapacidades: d(0),
    arl: d(4698),
    pensionado: false,
    salarioMensual: d(1000000),
    saludEmpleado: d(36000),
    pensionEmpleado: d(36000),
    fondoSolidaridad: d(0),
    riesgoDescripcion: 'Clase I',
    riesgoValor: d('0.522'),
    ...sobre,
  };
}

const LIQS = [
  { id: 10, ref: 'LIQ-2026-12-I', status: 2 },
  { id: 11, ref: 'LIQ-2026-12-II', status: 1 },
];

describe('Provisiones: auditoría y detalle', () => {
  it('auditoría: alerta si lo guardado o lo contabilizado difiere más que la tolerancia', () => {
    const tot = totalesVacios();
    tot.cesantias = d(1000);
    const cont = { ...totalesVacios(), salud: null, sena: null, icbf: null, total_neto: null };
    cont.cesantias = d(1000);
    const ok = auditoriaConceptos({ id: 1, cesantias: d(1050) }, tot, cont, d(100));
    expect(ok.alertaGuardado).toBe(false);
    expect(ok.alertaContable).toBe(false);
    expect(ok.conceptos.find((c) => c.concepto === 'salud')?.dif_contable).toBeNull();
    const mal = auditoriaConceptos({ id: 1, cesantias: d(1200) }, tot, cont, d(100));
    expect(mal.alertaGuardado).toBe(true);
    // sin fila guardada todo cuenta como 0
    expect(auditoriaConceptos(null, tot, cont, d(100)).alertaGuardado).toBe(true);
  });

  it('detalle: fórmula por liquidación en el mes completo, motivo y bloques', () => {
    const e = esperadoMes({
      filas: [fila(), fila({ idUsuario: 4, idLiquidacion: 11 })],
      liquidaciones: LIQS,
      liquidacionesContrato: [],
      retiradosAntes: [],
      config: cfg,
      explicar: true,
    });
    const c = conceptosDetalle(e, e.empleados, null, cfg);
    expect(c.cesantias?.formula).toBe('LIQ-2026-12-I $83.300 + LIQ-2026-12-II $83.300 = $166.600');
    expect(c.salud?.motivo_codigo).toBe('EXONERADO_114_1');
    expect(c.salud?.motivo_texto).toBe(
      'Exonerada (Art. 114-1 E.T.): los 2 empleado(s) ganan menos de 10 SMMLV ($13.000.000). Sin exoneración sería $153.000 (8,5% del IBC del período $1.800.000).',
    );
    expect(c.riesgos_laborales?.nota).toBe('Clase I 0,522%: $9.396 (2 empl.)');
    expect(c.caja_compensacion?.nota).toBe('4 %: no tiene exoneración.');
    expect(c.total_seguridad_social?.formula).toBe(
      'Salud $0 + Pensión $216.000 + ARL $9.396 = $225.396',
    );
    // Una liquidación: por empleados
    const una = e.empleados.filter((x) => x.fk_liquidacion === 10);
    expect(conceptosDetalle(e, una, 10, cfg).cesantias?.formula).toBe(
      'Suma de 1 fila(s) de empleados = $83.300',
    );
    expect(conceptosDetalle(e, [], null, cfg).cesantias?.motivo_codigo).toBe('SIN_NOMINAS');
  });
});
