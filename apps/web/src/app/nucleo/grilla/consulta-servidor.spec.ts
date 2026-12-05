import { aConsultaServidor } from './consulta-servidor';

describe('aConsultaServidor', () => {
  it('página, orden permitido y filtros', () => {
    expect(
      aConsultaServidor(
        { skip: 50, take: 50, sorted: [{ name: 'nombre', direction: 'descending' }] },
        [{ campo: 'ref', operador: 'contiene', valores: ['a'] }],
        ['nombre'],
      ),
    ).toEqual({
      desde: 50,
      cantidad: 50,
      orden: { campo: 'nombre', descendente: true },
      filtros: [{ campo: 'ref', operador: 'contiene', valores: ['a'] }],
    });
  });

  it('una columna que el servidor no ordena: sin orden', () => {
    expect(
      aConsultaServidor({ sorted: [{ name: 'naturaleza' }] }, [], ['nombre']).orden,
    ).toBeNull();
  });
});
