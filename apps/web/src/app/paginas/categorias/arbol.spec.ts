import { conDescendientes, hijosPorPadre, normalizar, renglones, rutas } from './arbol';

const n = (id: number, nombre: string, idPadre: number | null, posicion = 0) => ({
  id,
  nombre,
  idPadre,
  posicion,
});
// 5 Pasillos › (12 Bebidas › 13 Gaseosas, 11 Aseo); 20 DIAN (posición 1).
const LISTA = [
  n(12, 'Bebidas', 5),
  n(20, 'DIAN', null, 1),
  n(13, 'Gaseosas', 12),
  n(5, 'Pasillos', null),
  n(11, 'Aseo', 5),
];

describe('árbol de categorías', () => {
  it('ordena por posición y nombre; muestra solo los hijos de los abiertos', () => {
    expect(renglones(LISTA, new Set()).map((r) => r.nodo.nombre)).toEqual(['Pasillos', 'DIAN']);
    const r = renglones(LISTA, new Set([5, 12]));
    expect(r.map((x) => `${x.nivel}:${x.nodo.nombre}`)).toEqual([
      '0:Pasillos',
      '1:Aseo',
      '1:Bebidas',
      '2:Gaseosas',
      '0:DIAN',
    ]);
    expect(r[0]).toMatchObject({ hijos: 2, abierto: true });
  });

  it('la búsqueda (sin tildes) muestra las que coinciden y sus ancestros, abiertos', () => {
    const r = renglones([...LISTA, n(14, 'Aguas', 12)], new Set(), 'GASEOSAS');
    expect(r.map((x) => [x.nodo.nombre, x.coincide])).toEqual([
      ['Pasillos', false],
      ['Bebidas', false],
      ['Gaseosas', true],
    ]);
    expect(normalizar(' Aromáticas ')).toBe('aromaticas');
  });

  it('un nodo con padre inexistente o en un ciclo se muestra como raíz', () => {
    const mapa = hijosPorPadre([n(1, 'A', 99), n(2, 'B', 3), n(3, 'C', 2)]);
    expect((mapa.get(null) ?? []).map((x) => x.id)).toEqual([1, 2, 3]);
  });

  it('rutas y descendientes', () => {
    expect(rutas(LISTA).get(13)).toBe('Pasillos › Bebidas › Gaseosas');
    expect([...conDescendientes(LISTA, 5)].sort((a, b) => a - b)).toEqual([5, 11, 12, 13]);
  });

  it('la búsqueda también encuentra por código rápido', () => {
    const conCodigo = LISTA.map((x) => (x.id === 13 ? { ...x, codigo: 'GAS01' } : x));
    const r = renglones(conCodigo, new Set(), 'gas0');
    expect(r.filter((x) => x.coincide).map((x) => x.nodo.nombre)).toEqual(['Gaseosas']);
  });
});
