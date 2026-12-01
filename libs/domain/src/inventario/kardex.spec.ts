import { calcularKardex, type MovimientoKardex } from './kardex.js';

const m = (id: number, fecha: string, cantidad: string, precio = '0'): MovimientoKardex => ({
  id,
  fecha: `${fecha} 10:00:00`,
  cantidad,
  precio,
  tipo: Number(cantidad) >= 0 ? 0 : 1,
  documento: null,
  tipoOrigen: null,
  causa: 'correccion',
  etiqueta: null,
  bodega: 'Principal',
  usuario: 'ana',
});

describe('kárdex por promedio ponderado', () => {
  it('entradas recalculan el promedio, salidas salen al promedio, en decimal exacto', () => {
    const k = calcularKardex(
      [m(1, '2026-11-01', '10', '1000'), m(2, '2026-11-02', '5', '1300'), m(3, '2026-11-03', '-3')],
      null,
      '0',
    );
    // (10×1000 + 5×1300) / 15 = 1100
    expect(k.renglones[1]).toMatchObject({
      saldoCantidad: '15',
      saldoCosto: '1100',
      saldoValor: '16500',
    });
    expect(k.renglones[2]).toMatchObject({
      salidaCantidad: '3',
      salidaCosto: '1100',
      salidaTotal: '3300',
    });
    expect(k.saldoFinal).toEqual({ cantidad: '12', costo: '1100', valor: '13200' });
    expect(k.totales).toEqual({
      entradaCantidad: '15',
      entradaTotal: '16500',
      salidaCantidad: '3',
      salidaTotal: '3300',
    });
  });

  it('lo anterior al período queda en el saldo inicial; sin precio entra al promedio (estimado)', () => {
    const k = calcularKardex(
      [m(1, '2026-10-01', '4', '250'), m(2, '2026-11-05', '2'), m(3, '2026-11-06', '0.1', '0.3')],
      '2026-11-01',
      '0',
    );
    expect(k.saldoInicial).toEqual({ cantidad: '4', costo: '250', valor: '1000' });
    expect(k.renglones.map((r) => r.id)).toEqual([2, 3]);
    expect(k.renglones[0]).toMatchObject({ entradaCosto: '250', costoEstimado: true });
    // 0.1 × 0.3 sin el ruido de float (0.030000000000000002).
    expect(k.renglones[1]?.entradaTotal).toBe('0.03');
  });

  it('salida sin entradas con costo usa el PMP del producto; saldo negativo reinicia el promedio', () => {
    const k = calcularKardex(
      [m(1, '2026-11-01', '-2'), m(2, '2026-11-02', '5', '900')],
      null,
      '800',
    );
    expect(k.renglones[0]).toMatchObject({
      salidaCosto: '800',
      costoEstimado: true,
      saldoCantidad: '-2',
    });
    expect(k.renglones[1]).toMatchObject({ saldoCantidad: '3', saldoCosto: '900' });
  });

  it('sin movimientos en el período: el saldo inicial es todo lo acumulado', () => {
    const k = calcularKardex([m(1, '2026-10-01', '3', '100')], '2026-11-01', '0');
    expect(k.saldoInicial).toEqual(k.saldoFinal);
    expect(k.renglones).toEqual([]);
  });
});
