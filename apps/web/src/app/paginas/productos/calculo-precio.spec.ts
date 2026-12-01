import { margenDesdePrecio, precioDesdeMargen, redondearPrecio } from './calculo-precio';

describe('cálculo de precio (pestaña Precios)', () => {
  it('redondea como integros', () => {
    expect(redondearPrecio(10950.5, null)).toBe(10951);
    expect(redondearPrecio(10950.2, 0.3)).toBe(10950);
    expect(redondearPrecio(10950.5, 0.3)).toBe(10950.5);
  });

  it('utilidad y rentabilidad, ida y vuelta', () => {
    const utilidad = precioDesdeMargen(10000, 20, 'utilidad', 19);
    expect(utilidad).toBeCloseTo(14280, 6);
    expect(margenDesdePrecio(14280, 10000, 'utilidad', 19)).toBeCloseTo(20, 6);
    const rent = precioDesdeMargen(10000, 20, 'rentabilidad', 0);
    expect(rent).toBeCloseTo(12500, 6);
    expect(margenDesdePrecio(12500, 10000, 'rentabilidad', 0)).toBeCloseTo(20, 6);
  });

  it('sin precio de compra o rentabilidad de 100 % no calcula', () => {
    expect(precioDesdeMargen(0, 20, 'utilidad', 19)).toBeNull();
    expect(precioDesdeMargen(1000, 100, 'rentabilidad', 19)).toBeNull();
    expect(margenDesdePrecio(1000, 0, 'utilidad', 19)).toBeNull();
  });
});
