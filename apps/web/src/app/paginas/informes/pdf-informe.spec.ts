import { condicionesParametros, corto, describirFiltro } from './pdf-informe';
import type { ColumnaInforme, ParametroInforme } from './informes-def';

describe('PDF de los informes', () => {
  it('búsqueda de varios: los textos elegidos o, sin ellos, los ids', () => {
    const p: ParametroInforme[] = [
      { clave: 'productos', etiqueta: 'Productos', tipo: 'busqueda', varios: true },
    ];
    expect(
      condicionesParametros(p, { productos: [4, 9] }, () => [], { productos: 'Arroz, Sal' }),
    ).toEqual(['Productos: Arroz, Sal']);
    expect(condicionesParametros(p, { productos: [4, 9] }, () => [], {})).toEqual([
      'Productos: 4, 9',
    ]);
    expect(condicionesParametros(p, { productos: [] }, () => [], {})).toEqual([]);
  });

  it('describe los parámetros aplicados como en pantalla', () => {
    const parametros: ParametroInforme[] = [
      { clave: 'desde', etiqueta: 'Desde', tipo: 'fecha' },
      { clave: 'bodega', etiqueta: 'Bodega', tipo: 'opcion', opciones: [{ valor: 3, texto: 'Centro' }] },
      { clave: 'grupos', etiqueta: 'Grupos', tipo: 'varias' },
      { clave: 'tercero', etiqueta: 'Cliente', tipo: 'busqueda' },
      { clave: 'anulados', etiqueta: 'Incluir anulados', tipo: 'siNo' },
      { clave: 'vacio', etiqueta: 'Vacío', tipo: 'texto' },
      { clave: 'ninguno', etiqueta: 'Ninguno', tipo: 'siNo' },
    ];
    const opciones = (p: ParametroInforme) =>
      p.opciones ?? [
        { valor: 1, texto: 'Aseo' },
        { valor: 2, texto: 'Granos' },
      ];
    expect(
      condicionesParametros(
        parametros,
        {
          desde: '2026-12-01',
          bodega: 3,
          grupos: [2, 1],
          tercero: 77,
          anulados: true,
          vacio: '',
          ninguno: false,
        },
        opciones,
        { tercero: 'Ana Pérez' },
      ),
    ).toEqual([
      'Desde: 01/12/2026',
      'Bodega: Centro',
      'Grupos: Granos, Aseo',
      'Cliente: Ana Pérez',
      'Incluir anulados',
    ]);
  });

  it('describe los filtros de columna', () => {
    const texto: ColumnaInforme = { campo: 'p', titulo: 'Producto', tipo: 'texto' };
    const fecha: ColumnaInforme = { campo: 'f', titulo: 'Fecha', tipo: 'fecha' };
    const moneda: ColumnaInforme = { campo: 'm', titulo: 'Total', tipo: 'moneda' };
    const lista: ColumnaInforme = { campo: 'e', titulo: 'Estado', tipo: 'texto' };
    expect(describirFiltro(texto, { tipo: 'texto', operador: 'contiene', valor: 'arroz' })).toBe(
      'Producto contiene "arroz"',
    );
    expect(describirFiltro(fecha, { tipo: 'fecha', desde: '2026-12-01', hasta: '2026-12-08' })).toBe(
      'Fecha del 01/12/2026 al 08/12/2026',
    );
    expect(describirFiltro(fecha, { tipo: 'fecha', desde: null, hasta: '2026-12-08' })).toBe(
      'Fecha hasta 08/12/2026',
    );
    expect(describirFiltro(moneda, { tipo: 'numero', operador: 'mayor', valor: 1000 })).toMatch(
      /^Total > .*1\.000/,
    );
    expect(
      describirFiltro(moneda, { tipo: 'numero', operador: 'entre', valor: 1, hasta: 5 }),
    ).toMatch(/^Total entre .*1 y .*5/);
    expect(
      describirFiltro(lista, { tipo: 'lista', valores: ['1', '9'] }, [{ valor: '1', texto: 'Pagada' }]),
    ).toBe('Estado: Pagada, 9');
  });

  it('corta los textos largos', () => {
    expect(corto('abc', 3)).toBe('abc');
    expect(corto('abcdef', 4)).toBe('abc…');
  });
});
