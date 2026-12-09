import { describe, expect, it } from 'vitest';
import { impuestosCompraDeLineas } from './facturas-proveedor.service.js';

const vacios = {
  ibua: null,
  icui: null,
  icl: null,
  adv: null,
  impuestoConsumo: null,
  incBolsas: null,
  otros: null,
};

describe('impuestosCompraDeLineas', () => {
  it('suma los impuestos especiales de las líneas cuando la cabecera no los trae', () => {
    // integros los guarda por línea y la cabecera queda en cero: la ficha no los mostraba.
    const r = impuestosCompraDeLineas(vacios, [
      { icui: '500.50', otrosImpuestos: '10.00' },
      { icui: '0.50', ibua: null },
    ]);
    expect(r).toEqual({ ...vacios, icui: '501.00', otros: '10.00' });
  });

  it('respeta el valor de la cabecera', () => {
    const r = impuestosCompraDeLineas({ ...vacios, ibua: '70.00' }, [{ ibua: '5.00' }]);
    expect(r.ibua).toBe('70.00');
  });
});
