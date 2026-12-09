import { cumple, FiltrosGrilla, ponerSeparadoresBusqueda } from './filtros';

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

describe('separadores de búsqueda en "contiene" (como Dolibarr)', () => {
  const contiene = (valor: string) => ({ tipo: 'texto' as const, operador: 'contiene' as const, valor });
  const api = (valor: string) => {
    const g = new FiltrosGrilla();
    g.poner('nombre', contiene(valor));
    return g.aApi();
  };
  afterEach(() => ponerSeparadoresBusqueda({ y: '/', o: ';' }));

  it('"/" exige todas las partes, en cualquier orden', () => {
    expect(api('arroz/500')).toEqual([
      { campo: 'nombre', operador: 'contiene', valores: ['arroz'] },
      { campo: 'nombre', operador: 'contiene', valores: ['500'] },
    ]);
    expect(cumple('ARROZ DIANA *500g', contiene('500 / arroz'))).toBe(true);
    expect(cumple('ARROZ DIANA *1000g', contiene('arroz/500'))).toBe(false);
  });

  it('";" acepta cualquiera de las opciones', () => {
    expect(api('arroz ; pasta')).toEqual([
      { campo: 'nombre', operador: 'contiene', valores: ['arroz', 'pasta'] },
    ]);
    expect(cumple('Pasta Doria', contiene('arroz;pasta'))).toBe(true);
    expect(cumple('Frijol', contiene('arroz;pasta'))).toBe(false);
  });

  it('combinados: primero por ";" y cada opción por "/"', () => {
    // arroz O (pasta Y 500) = (arroz O pasta) Y (arroz O 500)
    expect(api('arroz ; pasta/500')).toEqual([
      { campo: 'nombre', operador: 'contiene', valores: ['arroz', 'pasta'] },
      { campo: 'nombre', operador: 'contiene', valores: ['arroz', '500'] },
    ]);
    expect(cumple('Arroz Roa 1000g', contiene('arroz ; pasta/500'))).toBe(true);
    expect(cumple('Pasta Doria 500g', contiene('arroz ; pasta/500'))).toBe(true);
    expect(cumple('Pasta Doria 250g', contiene('arroz ; pasta/500'))).toBe(false);
  });

  it('solo en "contiene"; sin separador, el texto tal cual', () => {
    const g = new FiltrosGrilla();
    g.poner('ref', { tipo: 'texto', operador: 'igual', valor: 'a/b' });
    expect(g.aApi()).toEqual([{ campo: 'ref', operador: 'igual', valores: ['a/b'] }]);
    expect(api('leche')).toEqual([{ campo: 'nombre', operador: 'contiene', valores: ['leche'] }]);
    expect(api('/')).toEqual([{ campo: 'nombre', operador: 'contiene', valores: ['/'] }]);
  });

  it('usa los separadores de la empresa; vacío = apagado', () => {
    ponerSeparadoresBusqueda({ y: '+', o: '' });
    expect(api('a/b;c')).toEqual([{ campo: 'nombre', operador: 'contiene', valores: ['a/b;c'] }]);
    expect(api('a+b')).toHaveLength(2);
  });

  it('demasiadas combinaciones: busca el texto tal cual', () => {
    const valor = 'a/b/c ; d/e/f ; g/h/i';
    expect(api(valor)).toEqual([{ campo: 'nombre', operador: 'contiene', valores: [valor] }]);
  });
});
