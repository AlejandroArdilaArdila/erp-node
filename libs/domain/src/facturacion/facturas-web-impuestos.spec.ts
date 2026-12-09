import { describe, expect, it } from 'vitest';
import { impuestosDeLineas } from './facturas-web.service.js';

const sinExtras = {
  retefuente: null,
  reteiva: null,
  reteica: null,
  autorretencion: null,
  impuestoConsumo: null,
  icui: null,
  ibua: null,
  icl: null,
  adv: null,
  otrosImpuestos: null,
  ordenCompra: null,
  notaFacturacion: null,
  metodoPago: null,
  errorContable: null,
  comprobanteValidado: null,
};

describe('impuestosDeLineas', () => {
  it('suma los impuestos especiales de las líneas cuando la cabecera no los trae', () => {
    // Antes la ficha solo leía la cabecera (vacía en integros) y no mostraba el ICUI ni el IBUA.
    const r = impuestosDeLineas(sinExtras, [
      { icui: '1200.10', ibua: null },
      { icui: '0.20', ibua: '350.00' },
      { icui: null, adv: '0.00' },
    ]);
    expect(r).toEqual({ icui: '1200.30', ibua: '350.00' });
  });

  it('respeta el valor de la cabecera si existe', () => {
    const r = impuestosDeLineas({ ...sinExtras, icui: '999.00' }, [{ icui: '10.00' }]);
    expect(r).toEqual({});
  });
});
