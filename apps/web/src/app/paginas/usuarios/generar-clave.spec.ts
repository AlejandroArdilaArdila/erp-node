import { generarClave } from './ficha-usuario';

describe('generarClave', () => {
  it('14 caracteres, sin los que se confunden (0, O, 1, l, I) y distinta cada vez', () => {
    const claves = Array.from({ length: 50 }, () => generarClave());
    for (const c of claves) {
      expect(c).toHaveLength(14);
      expect(c).not.toMatch(/[0O1lI]/);
    }
    expect(new Set(claves).size).toBe(50);
  });
});
