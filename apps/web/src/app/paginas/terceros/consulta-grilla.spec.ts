import { aConsulta, aFiltros, FiltroNoSoportado } from './consulta-grilla';

describe('aConsulta (estado de la grilla → API de terceros)', () => {
  it('primera carga: desde 0, 50 filas, orden por defecto, sin filtros', () => {
    expect(aConsulta({ skip: 0, take: 50 })).toEqual({
      desde: 0,
      cantidad: 50,
      orden: null,
      filtros: [],
    });
  });

  it('paginación, orden descendente y filtros fijos de la pantalla', () => {
    expect(
      aConsulta({ skip: 100, take: 100, sorted: [{ name: 'nombre', direction: 'descending' }] }, [
        { campo: 'naturaleza', operador: 'igual', valores: ['cliente'] },
      ]),
    ).toEqual({
      desde: 100,
      cantidad: 100,
      orden: { campo: 'nombre', descendente: true },
      filtros: [{ campo: 'naturaleza', operador: 'igual', valores: ['cliente'] }],
    });
  });

  it('no ordena por naturaleza ni por columnas desconocidas', () => {
    expect(
      aConsulta({ sorted: [{ name: 'naturaleza', direction: 'ascending' }] }).orden,
    ).toBeNull();
    expect(aConsulta({ sorted: [{ name: 's.nom', direction: 'ascending' }] }).orden).toBeNull();
  });
});

describe('aFiltros (predicados de Syncfusion)', () => {
  it('AND entre columnas: un filtro por condición, con el operador de la API', () => {
    expect(
      aFiltros([
        {
          isComplex: true,
          condition: 'and',
          predicates: [
            { field: 'nombre', operator: 'contains', value: 'pérez' },
            { field: 'fechaCreacion', operator: 'greaterthanorequal', value: '2026-11-01' },
            { field: 'id', operator: 'lessThan', value: 10 },
          ],
        },
      ]),
    ).toEqual([
      { campo: 'nombre', operador: 'contiene', valores: ['pérez'] },
      { campo: 'fechaCreacion', operador: 'mayorIgual', valores: ['2026-11-01'] },
      { campo: 'id', operador: 'menor', valores: [10] },
    ]);
  });

  it('OR de la misma columna y operador: un filtro con varios valores', () => {
    expect(
      aFiltros([
        {
          isComplex: true,
          condition: 'or',
          predicates: [
            { field: 'ciudad', operator: 'equal', value: 'Bogotá, D.C.' },
            { field: 'ciudad', operator: 'equal', value: 'Cali' },
          ],
        },
      ]),
    ).toEqual([{ campo: 'ciudad', operador: 'igual', valores: ['Bogotá, D.C.', 'Cali'] }]);
  });

  it('una fecha como Date se manda como el día local', () => {
    expect(
      aFiltros([
        { field: 'fechaCreacion', operator: 'equal', value: new Date(2026, 10, 30, 23, 59) },
      ]),
    ).toEqual([{ campo: 'fechaCreacion', operador: 'igual', valores: ['2026-11-30'] }]);
  });

  it('rechaza lo que la API no puede expresar (OR de operadores distintos, columnas desconocidas)', () => {
    expect(() =>
      aFiltros([
        {
          isComplex: true,
          condition: 'or',
          predicates: [
            { field: 'nombre', operator: 'contains', value: 'a' },
            { field: 'nombre', operator: 'startswith', value: 'b' },
          ],
        },
      ]),
    ).toThrow(FiltroNoSoportado);
    expect(() => aFiltros([{ field: 'naturaleza', operator: 'equal', value: 'x' }])).toThrow(
      FiltroNoSoportado,
    );
    expect(() => aFiltros([{ field: 'nombre', operator: 'like', value: 'x' }])).toThrow(
      FiltroNoSoportado,
    );
  });
});
