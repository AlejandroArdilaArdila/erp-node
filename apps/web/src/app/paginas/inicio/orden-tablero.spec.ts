import {
  alternarContraido,
  aPreferencias,
  cambiarAncho,
  cambiarColor,
  contraerTodos,
  mostrar,
  moverVisible,
  ocultar,
} from './orden-tablero';
import type { ClaveWidget, WidgetCatalogo } from './tablero-api';

const w = (clave: string, oculto = false, contraido = false) =>
  ({
    clave: clave as ClaveWidget,
    oculto,
    contraido,
    ancho: 1,
    anchoPorDefecto: 1,
    color: null,
  }) as WidgetCatalogo;
const claves = (l: WidgetCatalogo[]) =>
  l.map((x) => `${x.clave}${x.oculto ? '*' : ''}${x.contraido ? '^' : ''}`);
const c = (x: string) => x as ClaveWidget;

describe('orden del tablero', () => {
  const base = [w('a'), w('b'), w('c'), w('d', true)];

  it('mueve entre visibles y deja los ocultos al final', () => {
    expect(claves(moverVisible(base, 0, 2))).toEqual(['b', 'c', 'a', 'd*']);
    expect(claves(moverVisible(base, 2, 0))).toEqual(['c', 'a', 'b', 'd*']);
  });

  it('un destino fuera de rango queda en el borde; un origen inválido no cambia nada', () => {
    expect(claves(moverVisible(base, 0, 99))).toEqual(['b', 'c', 'a', 'd*']);
    expect(moverVisible(base, 7, 0)).toBe(base);
  });

  it('ocultar pasa el widget a los ocultos; mostrar lo deja al final de los visibles y abierto', () => {
    expect(claves(ocultar(base, c('a')))).toEqual(['b', 'c', 'a*', 'd*']);
    const conContraidoOculto = [w('a'), w('d', true, true)];
    expect(claves(mostrar(conContraidoOculto, c('d')))).toEqual(['a', 'd']);
    expect(mostrar(base, c('a'))).toBe(base);
  });

  it('contraer uno y contraer/abrir todos los visibles', () => {
    expect(claves(alternarContraido(base, c('b')))).toEqual(['a', 'b^', 'c', 'd*']);
    expect(claves(contraerTodos(base, true))).toEqual(['a^', 'b^', 'c^', 'd*']);
    expect(contraerTodos(base, false)).toBe(base);
  });

  it('cambiar ancho; el mismo ancho no cambia nada', () => {
    expect(cambiarAncho(base, c('a'), 3)[0]!.ancho).toBe(3);
    expect(cambiarAncho(base, c('a'), 1)).toBe(base);
  });

  it('aPreferencias: orden, ocultos, contraídos y solo los anchos cambiados', () => {
    const lista = cambiarAncho(alternarContraido(base, c('b')), c('c'), 2);
    expect(aPreferencias(lista)).toEqual({
      orden: ['a', 'b', 'c', 'd'],
      ocultos: ['d'],
      contraidos: ['b'],
      anchos: { c: 2 },
      colores: {},
    });
  });

  it('cambiarColor: guarda el elegido; el de su área vuelve a "sin elección"', () => {
    const stock = [{ ...w('stock'), color: null }];
    const verde = cambiarColor(stock, c('stock'), 'verde');
    expect(verde[0]!.color).toBe('verde');
    expect(aPreferencias(verde).colores).toEqual({ stock: 'verde' });
    // 'ocre' es el color de fábrica de stock.
    expect(cambiarColor(verde, c('stock'), 'ocre')[0]!.color).toBeNull();
    expect(cambiarColor(stock, c('stock'), 'ocre')).toBe(stock);
  });
});
