import { Decimal } from '@erp/shared';
import { calculoAnticipoEjemplo as calculoAnticipo } from './pagos-nomina.ejemplo.js';
import { cuentasCesantias, lineasAnticipoVacaciones, lineasCesantiasFondo } from './lineas-pago.js';
import {
  errorMediosNeto,
  errorPlan,
  leerEntradaPago,
  type LineaPago,
  saldoLineas,
} from './pagos-nomina.js';

const d = (v: string) => Decimal.desdeTexto(v);

const valores = (ls: LineaPago[]) =>
  ls.map((l) => [
    l.cuenta,
    l.debito.toString(),
    l.credito.toString(),
    l.tercero.tipo,
    l.tercero.id,
  ]);

describe('leerEntradaPago', () => {
  it('fecha por defecto hoy, medios con coma decimal y totalNeto aceptado pero ignorado', () => {
    expect(
      leerEntradaPago(
        { medios: [{ idCuenta: 3, valor: '1000,50' }], totalNeto: 999999999 },
        '2026-12-09',
      ),
    ).toEqual({
      fecha: '2026-12-09',
      medios: [{ idCuenta: 3, valor: '1000.50' }],
      retencion: null,
    });
  });

  it('rechaza sin medios, cuentas repetidas, valores no positivos y campos desconocidos', () => {
    expect(leerEntradaPago({ medios: [] }, '2026-12-09')).toEqual({
      error: 'No hay métodos de pago asignados.',
    });
    expect(
      leerEntradaPago(
        {
          medios: [
            { idCuenta: 3, valor: '1' },
            { idCuenta: 3, valor: '2' },
          ],
        },
        '2026-12-09',
      ),
    ).toEqual({ error: 'Una cuenta está repetida en los medios de pago.' });
    expect(leerEntradaPago({ medios: [{ idCuenta: 3, valor: '0' }] }, 'x')).toHaveProperty('error');
    expect(
      leerEntradaPago({ medios: [{ idCuenta: 3, valor: '5' }], monto: 1 }, 'x'),
    ).toHaveProperty('error');
  });
});

describe('errorMediosNeto', () => {
  it('los medios deben sumar exactamente el neto', () => {
    const medios = [
      { idCuenta: 1, valor: '600000' },
      { idCuenta: 2, valor: '412000' },
    ];
    expect(errorMediosNeto(medios, d('1012000'))).toBeNull();
    expect(errorMediosNeto(medios, d('1012001'))).toBe(
      'Los medios de pago suman $ 1.012.000 y el neto a pagar es $ 1.012.001: deben sumar exactamente el neto.',
    );
  });
});

describe('lineasAnticipoVacaciones', () => {
  it('nota de causación cuadrada con el tercero de cada línea; el egreso solo paga el neto', () => {
    const { nota, egreso } = lineasAnticipoVacaciones(calculoAnticipo(), 'VAC-00012');
    expect(valores(nota)).toEqual([
      ['261005', '800000', '0', 3, 3],
      ['510506', '200000', '0', 3, 3],
      ['510503', '100000', '0', 3, 3],
      ['237005', '0', '44000', 2, 501],
      ['238030', '0', '44000', 2, 502],
      ['510570', '132000', '0', 2, 502],
      ['238030', '0', '132000', 2, 502],
      // La caja sin tercero: a nombre del empleado (como el PHP).
      ['510572', '44000', '0', 3, 3],
      ['237010', '0', '44000', 3, 3],
      ['250505', '0', '1012000', 3, 3],
    ]);
    expect(saldoLineas(nota).toString()).toBe('0');
    expect(nota.every((l) => l.centroCostos === 7)).toBe(true);
    expect(nota[0]?.descripcion).toBe('Vacaciones anticipadas - consume provisión - VAC-00012');
    expect(valores(egreso)).toEqual([['250505', '1012000', '0', 3, 3]]);
  });
});

describe('cesantías al fondo', () => {
  it('pasivo: débito de consolidadas si es clase 2; si no, crédito de cesantías; ajuste', () => {
    expect(
      cuentasCesantias({
        consolidadasDebito: '261010',
        consolidadasCredito: '',
        cesantiasCredito: '261005',
        cesantiasDebito: '510530',
      }),
    ).toEqual({ pasivo: '261010', ajuste: '510530' });
    expect(
      cuentasCesantias({
        consolidadasDebito: '510530',
        consolidadasCredito: '510531',
        cesantiasCredito: '261005',
        cesantiasDebito: '',
      }),
    ).toEqual({ pasivo: '261005', ajuste: '510531' });
    expect(
      cuentasCesantias({
        consolidadasDebito: '',
        consolidadasCredito: '',
        cesantiasCredito: '510530',
        cesantiasDebito: '',
      }).pasivo,
    ).toBe('');
  });

  const base = {
    cuentaPasivo: '261005',
    cuentaAjuste: '510530',
    idUsuario: 3,
    centroCostos: null,
    observacion: 'Pago Cesantías 2025 - CES-00004',
  };
  it('provisión menor: débito al pasivo y el faltante al gasto', () => {
    expect(
      valores(lineasCesantiasFondo({ ...base, provision: d('900000'), neto: d('1000000') })),
    ).toEqual([
      ['261005', '900000', '0', 3, 3],
      ['510530', '100000', '0', 3, 3],
    ]);
  });
  it('provisión mayor: el exceso se devuelve al gasto (crédito); sin provisión, todo al gasto', () => {
    expect(
      valores(lineasCesantiasFondo({ ...base, provision: d('1100000'), neto: d('1000000') })),
    ).toEqual([
      ['261005', '1100000', '0', 3, 3],
      ['510530', '0', '100000', 3, 3],
    ]);
    expect(valores(lineasCesantiasFondo({ ...base, provision: d('0'), neto: d('5') }))).toEqual([
      ['510530', '5', '0', 3, 3],
    ]);
  });
});

describe('errorPlan', () => {
  const linea = (debito: string, credito = '0'): LineaPago => ({
    cuenta: '1',
    detalle: 'x',
    descripcion: 'x',
    debito: d(debito),
    credito: d(credito),
    tercero: { tipo: 3, id: 3 },
    centroCostos: null,
  });
  const plan = {
    neto: d('100'),
    tercero: { tipo: 3 as const, id: 3 },
    observacion: 'x',
    nota: null,
    lineasEgreso: [linea('100')],
    avisos: [],
  };
  it('neto positivo, nota cuadrada y egreso igual al neto', () => {
    expect(errorPlan(plan)).toBeNull();
    expect(errorPlan({ ...plan, neto: d('0') })).toBe('No hay valor a pagar.');
    expect(errorPlan({ ...plan, lineasEgreso: [linea('99')] })).toBe(
      'Las líneas del egreso no cuadran con el neto a pagar.',
    );
    expect(errorPlan({ ...plan, nota: { observacion: 'n', lineas: [linea('1')] } })).toBe(
      'La nota de causación no cuadra (débitos distintos de créditos).',
    );
  });
});
