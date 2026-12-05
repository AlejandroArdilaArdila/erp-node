import {
  aplicarPreferencias,
  escribirPreferencias,
  leerPreferencias,
  type PreferenciasTablero,
} from './preferencias.js';

const PERMITIDOS = ['a', 'b', 'c', 'd'] as const;
const pref = (p: Partial<PreferenciasTablero>): PreferenciasTablero => ({
  orden: [],
  ocultos: [],
  contraidos: [],
  anchos: {},
  colores: {},
  ...p,
});
const resumen = (r: ReturnType<typeof aplicarPreferencias>) =>
  r.map(
    (w) =>
      `${w.clave}${w.oculto ? '*' : ''}${w.contraido ? '^' : ''}${w.ancho ?? ''}${w.color ? `:${w.color}` : ''}`,
  );

describe('preferencias del tablero', () => {
  it('sin preferencias: orden y ancho por defecto, todo visible y abierto', () => {
    expect(resumen(aplicarPreferencias(PERMITIDOS, null))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('orden del usuario primero; los que faltan al final en el orden por defecto', () => {
    const r = aplicarPreferencias(PERMITIDOS, pref({ orden: ['c', 'a'], ocultos: ['d'] }));
    expect(resumen(r)).toEqual(['c', 'a', 'b', 'd*']);
  });

  it('marca contraídos y aplica el ancho elegido', () => {
    const r = aplicarPreferencias(PERMITIDOS, pref({ contraidos: ['b'], anchos: { c: 3 } }));
    expect(resumen(r)).toEqual(['a', 'b^', 'c3', 'd']);
  });

  it('aplica el color elegido; uno que ya no está en la paleta se descarta al leer', () => {
    expect(resumen(aplicarPreferencias(PERMITIDOS, pref({ colores: { a: 'verde' } })))).toEqual([
      'a:verde',
      'b',
      'c',
      'd',
    ]);
    const leido = leerPreferencias(
      '{"v":1,"orden":[],"ocultos":[],"colores":{"a":"magenta","b":"#ff0000"}}',
    );
    expect(leido?.colores).toEqual({ a: 'magenta' });
  });

  it('ignora repetidos y widgets que ya no puede ver (permiso quitado)', () => {
    const r = aplicarPreferencias(
      ['a', 'b'],
      pref({ orden: ['x', 'b', 'b', 'a'], ocultos: ['x'] }),
    );
    expect(resumen(r)).toEqual(['b', 'a']);
  });

  it('lee lo que escribe; lo dañado o de otra versión = sin preferencias', () => {
    const p = pref({
      orden: ['b'],
      ocultos: ['a'],
      contraidos: ['b'],
      anchos: { b: 1 },
      colores: { b: 'ocre' },
    });
    expect(leerPreferencias(escribirPreferencias(p))).toEqual(p);
    expect(leerPreferencias(null)).toBeNull();
    expect(leerPreferencias('{no es json')).toBeNull();
    expect(leerPreferencias('{"v":2,"orden":[],"ocultos":[]}')).toBeNull();
    expect(leerPreferencias('{"v":1,"orden":"a","ocultos":[]}')).toBeNull();
    expect(leerPreferencias('{"v":1,"orden":[],"ocultos":[],"anchos":{"a":5}}')).toBeNull();
  });

  it('lo guardado antes de contraídos y anchos sigue sirviendo', () => {
    expect(leerPreferencias('{"v":1,"orden":["b"],"ocultos":["a"]}')).toEqual(
      pref({ orden: ['b'], ocultos: ['a'] }),
    );
  });
});
