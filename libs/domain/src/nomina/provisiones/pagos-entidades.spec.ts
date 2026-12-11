import { describe, expect, it } from 'vitest';
import { Decimal } from '@erp/shared';
import {
  armarPago,
  type CuentaConcepto,
  detalleDocumento,
  type EntidadMes,
  type LineaEntidad,
  margenAjuste,
  pesos,
  tratamientoPila,
} from './pagos-entidades.js';

/*
 * Vectores del PHP real (ProvisionesPagosEntidades de custom/nomina, e8e951d): pesos y margenAjuste
 * por php -r, y armarPago por reflexión con entidadesMes, nombreCuenta y las constantes simuladas
 * (sin base de datos).
 */

const D = (v: string) => Decimal.desdeTexto(v);
const linea = (cuenta: string, pendiente: string): LineaEntidad => ({
  fk_soc: 140,
  cuenta,
  fk_centro_costos: null,
  valor: D(pendiente),
  pagado: Decimal.CERO,
  pendiente: D(pendiente),
});
const entidad = (lineas: LineaEntidad[]): EntidadMes => ({
  fk_soc: 140,
  nombre: 'Protección SA.',
  nit: '800',
  tipo: 'AFP',
  tipo_label: 'Pensión (AFP)',
  causado: lineas.reduce((s, l) => s.sumar(l.valor), Decimal.CERO),
  pagado: Decimal.CERO,
  pendiente: lineas.reduce((s, l) => s.sumar(l.pendiente), Decimal.CERO),
  lineas,
});
const enero = entidad([linea('23803001', '700000'), linea('23803002', '300000')]);
const diciembre = entidad([linea('23803001', '3000')]);
const cuentas = (o: Record<string, string> = {}): Record<string, CuentaConcepto> => {
  const plan = new Set(['53151006', '53052005', '42505005']);
  const etiqueta: Record<string, string> = {
    AJUSTE_PESO: 'ajuste al peso',
    MORA: 'intereses de mora',
    MAYOR_VALOR: 'mayor valor de aportes',
  };
  const base: Record<string, string> = { AJUSTE_PESO: '53151006', ...o };
  return Object.fromEntries(
    Object.keys(etiqueta).map((c) => {
      const cta = base[c] ?? '';
      return [
        c,
        {
          cuenta: plan.has(cta) ? cta : '',
          msgFalta:
            cta !== ''
              ? `La cuenta ${cta} (${etiqueta[c]}) no existe o está inactiva en el plan de cuentas. Elige otra.`
              : `Elige la cuenta contable de ${etiqueta[c]}.`,
        },
      ];
    }),
  );
};
const armar = (
  valor: string | null,
  o: { concepto?: string; mesCorreccion?: string; cuentas?: Record<string, CuentaConcepto> } = {},
) =>
  armarPago({
    ent: enero,
    anio: 2026,
    mes: 1,
    valor: valor === null ? null : D(valor),
    concepto: o.concepto ?? '',
    mesCorreccion: o.mesCorreccion ?? '',
    margen: D('1000'),
    conAjustes: true,
    cuentas: o.cuentas ?? cuentas(),
    correccion: o.mesCorreccion === '2025-12' ? diciembre : null,
  });
const filas = (a: ReturnType<typeof armarPago>) =>
  a.status === 1
    ? a.filas.map((f) => [f.anio, f.mes, f.cuenta, f.valor.toString(), f.concepto])
    : a;

describe('pesos y margenAjuste (PHP)', () => {
  it('pesos: sin decimales salvo que los tenga', () => {
    expect(pesos(D('1234'))).toBe('$ 1.234');
    expect(pesos(D('1234.5'))).toBe('$ 1.234,50');
    expect(pesos(D('0'))).toBe('$ 0');
    expect(pesos(D('-2500'))).toBe('$ -2.500');
    expect(pesos(D('1000000.004'))).toBe('$ 1.000.000');
  });

  it('margenAjuste: vacío = $1.000, coma decimal, nunca negativo', () => {
    expect(margenAjuste('').toString()).toBe('1000');
    expect(margenAjuste(undefined).toString()).toBe('1000');
    expect(margenAjuste('2000').toString()).toBe('2000');
    expect(margenAjuste('1,5').toString()).toBe('1.5');
    expect(margenAjuste('-5').toString()).toBe('0');
    expect(margenAjuste('abc').toString()).toBe('0');
    expect(margenAjuste('1.000').toString()).toBe('1');
  });
});

describe('armarPago (vectores del PHP)', () => {
  it('excedente hasta el margen: ajuste al peso con la cuenta sugerida', () => {
    const a = armar('1000300');
    expect(filas(a)).toEqual([
      [2026, 1, '23803001', '700000', 'PAGO'],
      [2026, 1, '23803002', '300000', 'PAGO'],
      [2026, 1, '53151006', '300', 'AJUSTE_PESO'],
    ]);
    if (a.status !== 1) throw new Error('esperaba status 1');
    expect(a.excedente.toString()).toBe('300');
    expect(a.lineasEgreso[2]?.detalle).toBe('Ajuste al peso - pago Pensión (AFP) enero 2026');
    expect(a.cuentas_usadas).toEqual({ AJUSTE_PESO: '53151006' });
  });

  it('excedente mayor al margen sin concepto: pide el concepto', () => {
    expect(armar('1005000')).toMatchObject({
      status: 2,
      msg: 'El valor a pagar a Protección SA. supera lo pendiente en $ 5.000, más que el margen de ajuste al peso ($ 1.000). Indica a qué corresponde ese excedente.',
    });
  });

  it('intereses de mora a su cuenta', () => {
    const a = armar('1005000', { concepto: 'MORA', cuentas: cuentas({ MORA: '53052005' }) });
    expect(filas(a)).toEqual([
      [2026, 1, '23803001', '700000', 'PAGO'],
      [2026, 1, '23803002', '300000', 'PAGO'],
      [2026, 1, '53052005', '5000', 'MORA'],
    ]);
    if (a.status !== 1) throw new Error('esperaba status 1');
    expect(a.lineasEgreso[2]?.detalle).toBe('Intereses de mora - pago Pensión (AFP) enero 2026');
  });

  it('corrección de otro mes; el resto hasta el margen va al ajuste al peso', () => {
    const a = armar('1003500', { concepto: 'CORRECCION', mesCorreccion: '2025-12' });
    expect(filas(a)).toEqual([
      [2026, 1, '23803001', '700000', 'PAGO'],
      [2026, 1, '23803002', '300000', 'PAGO'],
      [2025, 12, '23803001', '3000', 'CORRECCION'],
      [2026, 1, '53151006', '500', 'AJUSTE_PESO'],
    ]);
    if (a.status !== 1) throw new Error('esperaba status 1');
    expect(a.lineasEgreso[2]?.detalle).toBe(
      'Pensión (AFP) por pagar - diciembre 2025 (corrección pagada en enero 2026)',
    );
    expect(a.desglose[2]).toMatchObject({ mes_label: 'Diciembre 2025', valor: D('3000') });
  });

  it('corrección con un resto mayor al margen: error', () => {
    expect(armar('1005000', { concepto: 'CORRECCION', mesCorreccion: '2025-12' })).toEqual({
      status: 0,
      msg: 'El excedente ($ 5.000) supera lo pendiente de diciembre 2025 ($ 3.000) en $ 2.000. Ajusta el valor o elige otro concepto.',
    });
  });

  it('abono: se reparte en proporción y queda pendiente', () => {
    const a = armar('500000.5');
    expect(filas(a)).toEqual([
      [2026, 1, '23803001', '350000', 'PAGO'],
      [2026, 1, '23803002', '150000.5', 'PAGO'],
    ]);
    if (a.status !== 1) throw new Error('esperaba status 1');
    expect(a.queda_pendiente.toString()).toBe('499999.5');
  });

  it('cuentas que faltan o no existen, y ajuste mayor al margen', () => {
    expect(armar('1000300', { cuentas: cuentas({ AJUSTE_PESO: '' }) })).toEqual({
      status: 0,
      falta_cuenta: 'AJUSTE_PESO',
      msg: 'El valor supera lo pendiente en $ 300 (ajuste al peso). Elige la cuenta contable de ajuste al peso.',
    });
    expect(armar('1005000', { concepto: 'AJUSTE_PESO' })).toEqual({
      status: 0,
      msg: 'El excedente ($ 5.000) supera el margen de ajuste al peso ($ 1.000). Elige otro concepto.',
    });
    expect(armar('1005000', { concepto: 'MORA', cuentas: cuentas({ MORA: '999' }) })).toEqual({
      status: 0,
      falta_cuenta: 'MORA',
      msg: 'La cuenta 999 (intereses de mora) no existe o está inactiva en el plan de cuentas. Elige otra.',
    });
  });
});

describe('detalleDocumento y tratamientoPila', () => {
  it('detalle: los ajustes del documento y la observación del cierre', () => {
    expect(detalleDocumento('PAGO:700000|PAGO:300000|AJUSTE_PESO:300', null)).toBe(
      'Ajuste al peso $ 300',
    );
    expect(detalleDocumento('CIERRE:2500', 'La planilla salió menor')).toBe(
      'Cierre de diferencia $ 2.500 · La planilla salió menor',
    );
  });

  it('tratamiento según la planilla frente a lo causado', () => {
    const t = (pila: string, causado: string, pagado = '0', pendiente = causado) =>
      tratamientoPila({
        pila: D(pila),
        causado: D(causado),
        pagado: D(pagado),
        pendiente: D(pendiente),
        margen: D('1000'),
      });
    expect(t('1000300', '1000000')).toMatchObject({ tratamiento: 'ajuste', a_pagar: D('1000300') });
    expect(t('1000000', '1000000').tratamiento).toBe('exacto');
    expect(t('1005000', '1000000').tratamiento).toBe('concepto');
    expect(t('999000', '1000000').tratamiento).toBe('menor');
    expect(t('1000000', '1000000', '1000000', '0')).toMatchObject({
      tratamiento: 'sin_pendiente',
      a_pagar: D('0'),
    });
    expect(t('0', '1000000').tratamiento).toBe('sin_pila');
    // Lo ya pagado del mes se descuenta de la planilla
    expect(t('1000300', '1000000', '400000', '600000').a_pagar.toString()).toBe('600300');
  });
});
