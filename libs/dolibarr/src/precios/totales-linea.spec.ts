import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Decimal } from '@erp/shared';
import { type BasePrecio, calcularTotalesLinea } from './totales-linea.js';

type Vector = [
  [string, string, string, string, BasePrecio],
  [string, string, string, string, string],
];

/** Vectores de calcul_price_total generados por el PHP real (vectores/generar-vectores-precio.php). */
const VECTORES = JSON.parse(
  readFileSync(fileURLToPath(new URL('./vectores/precio-linea.json', import.meta.url)), 'utf8'),
) as Vector[];

const d = (v: string) => Decimal.desdeTexto(v);

describe('calcularTotalesLinea (calcul_price_total de Dolibarr)', () => {
  it('hay vectores de las dos bases', () => {
    expect(VECTORES.length).toBeGreaterThan(1000);
    expect(new Set(VECTORES.map(([e]) => e[4]))).toEqual(new Set(['HT', 'TTC']));
  });

  it.each(VECTORES.map((v) => [v[0].join(' | '), v] as const))('%s', (_n, [e, s]) => {
    const r = calcularTotalesLinea({
      cantidad: d(e[0]),
      precio: d(e[1]),
      descuento: d(e[2]),
      iva: d(e[3]),
      base: e[4],
    });
    expect([
      r.totalSinIva.toString(),
      r.totalIva.toString(),
      r.totalConIva.toString(),
      r.precioSinIva.toString(),
      r.precioConIva.toString(),
    ]).toEqual(s.map((x) => d(x).toString()));
  });
});
