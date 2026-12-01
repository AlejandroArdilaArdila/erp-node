import { cumple, FiltrosGrilla } from './filtros';

describe('filtros de grilla', () => {
  it('texto: sin tildes ni mayúsculas', () => {
    expect(cumple('José Pérez', { tipo: 'texto', operador: 'contiene', valor: 'perez' })).toBe(
      true,
    );
    expect(cumple('José Pérez', { tipo: 'texto', operador: 'empiezaCon', valor: 'JOSE' })).toBe(
      true,
    );
    expect(cumple('José Pérez', { tipo: 'texto', operador: 'terminaCon', valor: 'jose' })).toBe(
      false,
    );
    expect(cumple(null, { tipo: 'texto', operador: 'distinto', valor: 'x' })).toBe(true);
  });

  it('números y entre', () => {
    expect(cumple(5, { tipo: 'numero', operador: 'mayor', valor: 4 })).toBe(true);
    expect(cumple('7', { tipo: 'numero', operador: 'entre', valor: 5, hasta: 7 })).toBe(true);
    expect(cumple(null, { tipo: 'numero', operador: 'menor', valor: 4 })).toBe(false);
  });

  it('fechas por día, con desde y/o hasta', () => {
    const f = { tipo: 'fecha' as const, desde: '2026-11-01', hasta: '2026-11-30' };
    expect(cumple('2026-11-30 23:59:00', f)).toBe(true);
    expect(cumple('2026-12-01 00:00:00', f)).toBe(false);
    expect(cumple('2026-10-01', { tipo: 'fecha', desde: null, hasta: '2026-11-01' })).toBe(true);
  });

  it('lista: uno o varios valores', () => {
    expect(cumple(1, { tipo: 'lista', valores: ['1', '0'] })).toBe(true);
    expect(cumple('cliente', { tipo: 'lista', valores: ['proveedor'] })).toBe(false);
  });

  it('para la API: entre y rangos de fecha son dos filtros; los vacíos se quitan', () => {
    const g = new FiltrosGrilla();
    g.poner('total', { tipo: 'numero', operador: 'entre', valor: 10, hasta: 20 });
    g.poner('creado', { tipo: 'fecha', desde: '2026-11-01', hasta: null });
    g.poner('nombre', { tipo: 'texto', operador: 'contiene', valor: '  ' });
    g.poner('estado', { tipo: 'lista', valores: ['1'] });
    expect(g.aApi()).toEqual([
      { campo: 'total', operador: 'mayorIgual', valores: [10] },
      { campo: 'total', operador: 'menorIgual', valores: [20] },
      { campo: 'creado', operador: 'mayorIgual', valores: ['2026-11-01'] },
      { campo: 'estado', operador: 'igual', valores: ['1'] },
    ]);
    g.limpiar();
    expect(g.filtros().size).toBe(0);
  });
});
