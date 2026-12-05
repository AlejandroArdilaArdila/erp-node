import { trazoMonotono } from './grafico-lineas';

/** Números del trazo como pares [x, y]. */
const pares = (d: string) => {
  const n = (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  return Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i]!, n[2 * i + 1]!]);
};

describe('trazoMonotono', () => {
  it('vacío, un punto y que pase exactamente por cada punto', () => {
    expect(trazoMonotono([])).toBe('');
    expect(trazoMonotono([[5, 10]])).toBe('M5,10');
    const d = trazoMonotono([
      [0, 100],
      [500, 40],
      [1000, 70],
    ]);
    expect(d.startsWith('M0,100')).toBe(true);
    expect(d).toContain(' 500,40 C');
    expect(d.endsWith(' 1000,70')).toBe(true);
  });

  it('no baja de cero (y = 100) ni pasa del máximo entre puntos', () => {
    // Ventas en cero, un pico y otra vez cero: una Bézier simple bajaría de cero al lado del pico.
    const d = trazoMonotono([
      [0, 100],
      [250, 100],
      [500, 0],
      [750, 100],
      [1000, 100],
    ]);
    for (const [, y] of pares(d)) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(100);
    }
  });

  it('un tramo plano queda plano', () => {
    const d = trazoMonotono([
      [0, 60],
      [500, 60],
      [1000, 60],
    ]);
    expect(pares(d).every(([, y]) => y === 60)).toBe(true);
  });
});
