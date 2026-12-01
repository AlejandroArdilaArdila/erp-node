import { aplicarPreferencias, escribirPreferencias, leerPreferencias } from './preferencias.js';

const PERMITIDOS = ['a', 'b', 'c', 'd'] as const;

describe('preferencias del tablero', () => {
  it('sin preferencias: orden por defecto, todo visible', () => {
    expect(aplicarPreferencias(PERMITIDOS, null)).toEqual([
      { clave: 'a', oculto: false },
      { clave: 'b', oculto: false },
      { clave: 'c', oculto: false },
      { clave: 'd', oculto: false },
    ]);
  });

  it('orden del usuario primero; los que faltan al final en el orden por defecto', () => {
    const r = aplicarPreferencias(PERMITIDOS, { orden: ['c', 'a'], ocultos: ['d'] });
    expect(r.map((w) => w.clave)).toEqual(['c', 'a', 'b', 'd']);
    expect(r.find((w) => w.clave === 'd')?.oculto).toBe(true);
  });

  it('ignora repetidos y widgets que ya no puede ver (permiso quitado)', () => {
    const r = aplicarPreferencias(['a', 'b'], { orden: ['x', 'b', 'b', 'a'], ocultos: ['x'] });
    expect(r).toEqual([
      { clave: 'b', oculto: false },
      { clave: 'a', oculto: false },
    ]);
  });

  it('lee lo que escribe; lo dañado o de otra versión = sin preferencias', () => {
    const p = { orden: ['b'], ocultos: ['a'] };
    expect(leerPreferencias(escribirPreferencias(p))).toEqual(p);
    expect(leerPreferencias(null)).toBeNull();
    expect(leerPreferencias('{no es json')).toBeNull();
    expect(leerPreferencias('{"v":2,"orden":[],"ocultos":[]}')).toBeNull();
    expect(leerPreferencias('{"v":1,"orden":"a","ocultos":[]}')).toBeNull();
  });
});
