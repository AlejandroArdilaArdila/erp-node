import { sqlCodigosBarras } from './codigos-barras.js';

describe('sqlCodigosBarras', () => {
  it('usa el alias del producto', () => {
    expect(sqlCodigosBarras('pr')).toContain('cb.fk_product = pr.rowid');
    expect(sqlCodigosBarras()).toContain('cb.fk_product = p.rowid');
  });

  it('rechaza un alias que no es un identificador', () => {
    expect(() => sqlCodigosBarras('p; DROP')).toThrow();
  });
});
