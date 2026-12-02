import { calcular, cobrarParaRecibir, type TarifasPasarelas } from './calculadora-pasarelas';

const T: TarifasPasarelas = {
  wompi: [],
  bold: [],
  iva_comision: 19,
  retefuente: 1.5,
  reteiva: 15,
  reteica: 9.66,
  iva_venta: 19,
  gmf: 0.4,
};
const debito = { id: 'w', nombre: 'Débito', grupo: 'tarjeta' as const, pct: 2.65, fijo: 700, nota: '' };
const todo = { iva: true, rf: true, ri: true, rc: true, gmf: true };

describe('calculadora de comisiones (comisiones.php)', () => {
  it('355.000 con débito Wompi e IVA de la comisión', () => {
    const r = calcular(T, 355_000, debito, { iva: true, rf: false, ri: false, rc: false, gmf: false });
    expect(r.com).toBeCloseTo(10_107.5, 6);
    expect(r.iva).toBeCloseTo(1_920.425, 6);
    expect(r.neto).toBeCloseTo(342_972.075, 6);
  });

  it('al revés: lo que hay que cobrar deja exactamente lo pedido (redondeo arriba)', () => {
    const M = cobrarParaRecibir(T, 355_000, debito, todo);
    expect(calcular(T, M, debito, todo).neto).toBeGreaterThanOrEqual(355_000);
    expect(calcular(T, M - 1, debito, todo).neto).toBeLessThan(355_000);
  });
});
