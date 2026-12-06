import { describe, expect, it } from 'vitest';
import {
  lineaResultado,
  lineasCierre,
  periodoSugerido,
  type SaldoResultado,
} from './cierre-fiscal.reglas.js';

const s = (cuenta: string, saldo: string, idTercero = 0): SaldoResultado => ({
  cuenta,
  nombreCuenta: `Cuenta ${cuenta}`,
  tipoTercero: idTercero ? 2 : 0,
  idTercero,
  tercero: idTercero ? `T${idTercero}` : '',
  saldo,
});

describe('lineasCierre', () => {
  it('ingresos al débito, gastos y costos al crédito, y el resultado', () => {
    const r = lineasCierre([
      s('413505', '-1000.00', 7),
      s('510506', '300.00'),
      s('613505', '450.50'),
      s('720505', '49.50'),
      s('110505', '999.00'),
    ]);
    expect(r.lineas.map((l) => [l.cuenta, l.clase, l.debito, l.credito])).toEqual([
      ['413505', 'Ingreso', '1000.00', '0.00'],
      ['510506', 'Gasto', '0.00', '300.00'],
      ['613505', 'Costo', '0.00', '450.50'],
      ['720505', 'Costo', '0.00', '49.50'],
    ]);
    expect(r.resumen).toEqual({
      ingresos: '1000.00',
      gastos: '300.00',
      costos: '500.00',
      resultado: '200.00',
      tipo: 'utilidad',
    });
  });

  it('saldo contrario a la naturaleza y saldos en cero', () => {
    const r = lineasCierre([s('413505', '25.00'), s('510506', '0.004'), s('530505', '-5.00')]);
    expect(r.lineas.map((l) => [l.cuenta, l.debito, l.credito])).toEqual([
      ['413505', '0.00', '25.00'],
      ['530505', '5.00', '0.00'],
    ]);
    expect(r.resumen.resultado).toBe('-20.00');
    expect(r.resumen.tipo).toBe('perdida');
  });

  it('el resultado sale de las líneas redondeadas: la nota cuadra al centavo (corrige integros)', () => {
    const r = lineasCierre([s('413505', '-100.005'), s('510506', '33.335'), s('510507', '33.335')]);
    const res = lineaResultado(r.resumen, '360505', 'Utilidad');
    const todas = [...r.lineas, ...(res ? [res] : [])];
    const centavos = (v: string) => Math.round(Number(v) * 100);
    const d = todas.reduce((a, l) => a + centavos(l.debito), 0);
    const c = todas.reduce((a, l) => a + centavos(l.credito), 0);
    expect(d).toBe(c);
    expect(res?.credito).toBe('33.33');
  });
});

describe('lineaResultado', () => {
  it('pérdida al débito y nada si es cero', () => {
    const p = lineasCierre([s('510506', '80.00')]);
    expect(lineaResultado(p.resumen, '361005', 'Pérdida')).toMatchObject({
      cuenta: '361005',
      debito: '80.00',
      credito: '0.00',
    });
    const cero = lineasCierre([s('413505', '-10.00'), s('510506', '10.00')]);
    expect(lineaResultado(cero.resumen, '360505', 'Utilidad')).toBeNull();
  });
});

describe('periodoSugerido', () => {
  it('el año siguiente al último cierre (corrige integros: sugería un mes)', () => {
    expect(periodoSugerido('2025-12-31', '2026-12-06')).toEqual({
      desde: '2026-01-01',
      hasta: '2026-12-31',
    });
    expect(periodoSugerido(null, '2026-12-06')).toEqual({
      desde: '2026-01-01',
      hasta: '2026-12-31',
    });
  });
});
