import { describe, expect, it } from 'vitest';
import { totalesLineaNota } from './nota-credito-venta-web.js';

const linea = {
  cantidad: '3',
  subprecio: '10000',
  descuento: '10',
  iva: '19',
  totalSinIva: '27000',
  totalIva: '5130',
  totalConIva: '32130',
};

describe('totalesLineaNota', () => {
  it('con la cantidad completa copia los totales de la factura, negados', () => {
    const t = totalesLineaNota(linea, '3');
    expect([t.ht, t.tva, t.ttc]).toEqual(['-27000', '-5130', '-32130']);
    expect(t.proporcion.toString()).toBe('1');
  });

  it('con una cantidad parcial recalcula con el descuento de la línea (calcul_price_total)', () => {
    const t = totalesLineaNota(linea, '1');
    // 10000 × 1 × 0,9 = 9000; con IVA 19 % = 10710.
    expect([t.ht, t.tva, t.ttc]).toEqual(['-9000', '-1710', '-10710']);
  });

  it('redondea a dos decimales como Dolibarr', () => {
    const t = totalesLineaNota({ ...linea, subprecio: '3333.333', descuento: '0' }, '1');
    expect([t.ht, t.ttc]).toEqual(['-3333.33', '-3966.67']);
  });
});
