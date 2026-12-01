import { aPreferencias, mostrar, moverVisible, ocultar } from './orden-tablero';
import type { ClaveWidget, WidgetCatalogo } from './tablero-api';

const w = (clave: string, oculto = false) =>
  ({ clave: clave as ClaveWidget, oculto }) as WidgetCatalogo;
const claves = (l: WidgetCatalogo[]) => l.map((x) => `${x.clave}${x.oculto ? '*' : ''}`);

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

  it('ocultar pasa el widget a los ocultos; mostrar lo deja al final de los visibles', () => {
    expect(claves(ocultar(base, 'a' as ClaveWidget))).toEqual(['b', 'c', 'a*', 'd*']);
    expect(claves(mostrar(base, 'd' as ClaveWidget))).toEqual(['a', 'b', 'c', 'd']);
    expect(mostrar(base, 'a' as ClaveWidget)).toBe(base);
  });

  it('aPreferencias: orden completo y ocultos', () => {
    expect(aPreferencias(base)).toEqual({ orden: ['a', 'b', 'c', 'd'], ocultos: ['d'] });
  });
});
