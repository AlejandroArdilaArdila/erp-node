import { Decimal } from '@erp/shared';
import {
  cuentasEntidades,
  entidadesMes,
  etiquetaMes,
  porPagar,
  resumenMes,
} from './pagos-entidades.js';
import { configDe, fmtPct, fmtPesos, refProvision } from './provisiones.js';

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

describe('Provisiones: textos y configuración', () => {
  it('formatos de pesos y porcentajes como NominaContable', () => {
    expect(fmtPesos(d('1234567.5'))).toBe('$1.234.568');
    expect(fmtPesos(d(0))).toBe('$0');
    expect(fmtPesos(d(-1500))).toBe('$-1.500');
    expect(fmtPct(d('0.0833'))).toBe('8,33%');
    expect(fmtPct(d('0.12'))).toBe('12%');
    expect(fmtPct(d('0.522'), true)).toBe('0,522%');
    expect(refProvision(2026, 3)).toBe('APR-2026-03');
  });

  it('configuración: tasas de aportes normalizadas y exoneración como el PHP', () => {
    expect(cfg.aportes.tasas.salud.toString()).toBe('0.085');
    expect(cfg.tolerancia.toString()).toBe('100');
    // exempt_from_payment sin configurar cuenta como exonerada (getDolGlobalString !== '0')
    expect(configDe(new Map()).aportes.empresaExonerada).toBe(true);
    expect(configDe(new Map([['exempt_from_payment', '0']])).aportes.empresaExonerada).toBe(false);
    expect(configDe(new Map([['NOMINA_PROVISIONES_TOLERANCIA', '50']])).tolerancia.toString()).toBe(
      '50',
    );
  });
});

describe('Pago a entidades (lectura)', () => {
  const cuentas = cuentasEntidades(
    [
      { code: 'EPS', cuenta: '237005' },
      { code: 'AFP', cuenta: '238030' },
      { code: 'ARL', cuenta: '238030' },
      { code: 'CESANTIAS', cuenta: '251010' },
    ],
    ['238095'],
    ['251010'],
  );

  it('cuentas: compartidas entre tipos quedan sin tipo; cesantías fuera', () => {
    expect(cuentas.get('237005')).toBe('EPS');
    expect(cuentas.get('238030')).toBeNull();
    expect(cuentas.get('238095')).toBe('LIBRANZA');
    expect(cuentas.has('251010')).toBe(false);
  });

  it('causado, pagado y pendiente por entidad, ordenadas por tipo', () => {
    const ents = entidadesMes({
      cuentas,
      tiposPorTercero: new Map([[7, 'AFP']]),
      causado: [
        { fkSoc: 7, cuenta: '238030', centroCostos: null, valor: d('300000.004') },
        { fkSoc: 5, cuenta: '237005', centroCostos: 2, valor: d(200000) },
        { fkSoc: 5, cuenta: '237005', centroCostos: 3, valor: d('0.001') },
      ],
      pagado: [
        { fkSoc: 5, cuenta: '237005', centroCostos: 2, valor: d(200000) },
        { fkSoc: 8, cuenta: '238095', centroCostos: null, valor: d(5000) },
      ],
      terceros: new Map([[5, { nombre: 'EPS Sura', nit: '800' }]]),
    });
    expect(ents.map((e) => [e.fk_soc, e.tipo])).toEqual([
      [5, 'EPS'],
      [7, 'AFP'],
      [8, 'LIBRANZA'],
    ]);
    expect(ents[0]?.lineas).toHaveLength(1); // la línea de $0,001 se descarta
    expect(ents[0]?.pendiente.toString()).toBe('0');
    expect(ents[1]?.nombre).toBe('Tercero 7');
    expect(ents[1]?.causado.toString()).toBe('300000');
    // pago de una línea que ya no está causada: saldo a favor
    expect(ents[2]?.pendiente.toString()).toBe('-5000');
    const r = resumenMes(ents);
    expect(r.pendiente.toString()).toBe('300000');
    expect(r.pendientes).toBe(1);
    expect(r.entidades).toBe(3);
  });

  it('consolidado: primero las que deben, con el detalle de cada mes', () => {
    const mes = (anio: number, m: number, pend: number) => ({
      anio,
      mes: m,
      entidades: entidadesMes({
        cuentas,
        tiposPorTercero: new Map(),
        causado: [{ fkSoc: 5, cuenta: '237005', centroCostos: null, valor: d(1000) }],
        pagado: [{ fkSoc: 5, cuenta: '237005', centroCostos: null, valor: d(1000 - pend) }],
        terceros: new Map(),
      }),
    });
    const r = porPagar([mes(2026, 12, 400), mes(2026, 11, 0)]);
    expect(r[0]?.pendiente.toString()).toBe('400');
    expect(r[0]?.meses_pendientes).toBe(1);
    expect(r[0]?.meses.map((m) => m.mes_label)).toEqual(['Diciembre 2026', 'Noviembre 2026']);
    expect(etiquetaMes(2026, 1)).toBe('Enero 2026');
  });
});
