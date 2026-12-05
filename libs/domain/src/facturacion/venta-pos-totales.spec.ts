import { describe, expect, it } from 'vitest';
import { lineasParaSp, lineasSinTotales } from './venta-pos.parametros.js';

/** Línea como la manda el POS que no envía totales (B37): precio con y sin IVA, sin totales. */
const linea = (o: Record<string, unknown>) => ({ idProduct: 10, cant: 1, tva_tx: 19, ...o });

describe('B37: totales de líneas que llegan sin ellos (regla del POS: base con IVA, pesos enteros)', () => {
  it('calcula con el precio con IVA, como las líneas reales de mercaboy', () => {
    const [a, b, c] = lineasParaSp([
      linea({ precioUnitario: 51260.5042, precioUnitarioConIva: 61000 }),
      linea({ precioUnitario: 8319.32773, precioUnitarioConIva: 9900 }),
      linea({ precioUnitario: 23600, precioUnitarioConIva: 23600, tva_tx: 0 }),
    ]);
    expect([a.totalSinIva, a.totalIva, a.totalConIva]).toEqual([51261, 9739, 61000]);
    expect([b.totalSinIva, b.totalIva, b.totalConIva]).toEqual([8319, 1581, 9900]);
    expect([c.totalSinIva, c.totalIva, c.totalConIva]).toEqual([23600, 0, 23600]);
  });

  it('cantidad y descuento: round(precio con IVA × cantidad × (1 − descuento))', () => {
    const [l] = lineasParaSp([
      linea({ precioUnitarioConIva: 10200, cant: 3, descuentoPorcentaje: 10 }),
    ]);
    // 10200 × 3 × 0.9 = 27540; 27540 / 1.19 = 23142.857 → 23143
    expect([l.totalSinIva, l.totalIva, l.totalConIva]).toEqual([23143, 4397, 27540]);
  });

  it('sin precio con IVA: precio sin IVA × (1 + IVA)', () => {
    const [l] = lineasParaSp([linea({ precioUnitario: 8319.32773 })]);
    expect([l.totalSinIva, l.totalIva, l.totalConIva]).toEqual([8319, 1581, 9900]);
  });

  it('una línea que trae algún total, o que no trae precio, queda igual', () => {
    const [conTotal, sinPrecio] = lineasParaSp([
      linea({ precioUnitarioConIva: 9900, totalConIva: 9901 }),
      linea({}),
    ]);
    expect([conTotal.totalSinIva, conTotal.totalIva, conTotal.totalConIva]).toEqual([
      null,
      null,
      9901,
    ]);
    expect([sinPrecio.totalSinIva, sinPrecio.totalIva, sinPrecio.totalConIva]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('cuenta las líneas que llegaron sin totales (para ubicar al POS)', () => {
    expect(
      lineasSinTotales([linea({ precioUnitarioConIva: 9900 }), linea({ totalConIva: 1 })]),
    ).toBe(1);
  });
});
