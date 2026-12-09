import { describe, expect, it } from 'vitest';
import { calcularRetencion, type ParametrosRetencion } from './retencion.js';

const mensual: ParametrosRetencion = {
  tipoNomina: 3,
  periodo: 1,
  modoQuincenal: 'dividida',
  quincenaCompleta: 2,
  uvt: 47065,
};
const n = (d: unknown) => Number(String(d));

describe('calcularRetencion (asistente de nomina2.js)', () => {
  it('procedimiento 1: depuración y tabla del art. 383', () => {
    const r = calcularRetencion(
      { salary: 10000000, salarioDevengado: 10000000, fondoSolidaridad: 100000 },
      { withholdingmethod: 1, allsalaries: 10000000 },
      {},
      mensual,
    );
    expect(r.camino).toBe('procedimiento-1');
    if (!('retencion' in r)) throw new Error('sin retención');
    expect(n(r.detalle.salaryNonConstitutiveIncomeApplied)).toBe(9100000);
    expect(n(r.detalle.withholdingbase)).toBe(6825000);
    // (6.825.000 − 95 × 47.065) × 19 % = 447.226,75
    expect(n(r.retencion)).toBe(447227);
    expect(n(r.allsalaries)).toBe(10000000);
  });
  it('honorarios: el valor del servidor, quincenal dividido o completo en su quincena', () => {
    const q = { ...mensual, tipoNomina: 2 as const };
    const d = calcularRetencion({}, { wholeValue: 300000 }, {}, q);
    expect('retencion' in d && n(d.retencion)).toBe(150000);
    const c = calcularRetencion(
      {},
      { wholeValue: 300000 },
      {},
      { ...q, modoQuincenal: 'completa' },
    );
    expect('retencion' in c && n(c.retencion)).toBe(0);
  });
  it('procedimiento 2 fuera de junio y diciembre: el porcentaje guardado', () => {
    const r = calcularRetencion(
      {},
      { withholdingmethod: 2, allsalaries: 10000000, withholdingpercent: 5 },
      {},
      mensual,
    );
    expect(r.camino).toBe('semestral-directo');
    expect('retencion' in r && n(r.retencion)).toBe(500000);
  });
  it('sin acumulado (procedimiento 1) no aplica; sin método, tampoco', () => {
    expect(calcularRetencion({}, { withholdingmethod: 1 }, {}, mensual).camino).toBe('no-aplica');
    expect(calcularRetencion({}, {}, {}, mensual).camino).toBe('sin-metodo');
  });
});
