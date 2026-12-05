import {
  coloresDominantes,
  esquemaMaterial,
  hexAOklch,
  oklchAHex,
  sugerirPaleta,
  tonoALuz,
} from './color';

/** Luminancia relativa WCAG y contraste entre dos colores. */
function luminancia(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
}
const contraste = (a: string, b: string) => {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p);
  return ((x ?? 0) + 0.05) / ((y ?? 0) + 0.05);
};

/** Imagen de prueba: n píxeles de cada color (RGBA). */
function imagen(...partes: Array<[string, number, number?]>): number[] {
  const r: number[] = [];
  for (const [hex, n, alfa = 255] of partes) {
    const v = Number.parseInt(hex.slice(1), 16);
    for (let i = 0; i < n; i++) r.push((v >> 16) & 255, (v >> 8) & 255, v & 255, alfa);
  }
  return r;
}

describe('colores de la interfaz', () => {
  it('ida y vuelta sRGB ↔ OKLCH', () => {
    for (const hex of ['#c8102e', '#005cbb', '#1f3a93', '#ffffff', '#000000', '#7a7a7a']) {
      expect(oklchAHex(hexAOklch(hex))).toBe(hex);
    }
  });

  it('el tono es la luz L* de Material: tono 50 de un gris = #777777', () => {
    expect(oklchAHex({ l: tonoALuz(50), c: 0, h: 0 })).toBe('#777777');
    expect(oklchAHex({ l: tonoALuz(100), c: 0, h: 0 })).toBe('#ffffff');
  });

  it('el esquema siempre se lee: texto sobre principal, contenedor y superficie con contraste AA', () => {
    for (const primario of ['#c8102e', '#ffd100', '#00a651', '#7fdbff', '#111111']) {
      const e = esquemaMaterial({ primario, secundario: null, terciario: null });
      expect(contraste(e['primary'] ?? '', e['on-primary'] ?? '')).toBeGreaterThanOrEqual(4.5);
      expect(
        contraste(e['primary-container'] ?? '', e['on-primary-container'] ?? ''),
      ).toBeGreaterThanOrEqual(4.5);
      expect(contraste(e['surface'] ?? '', e['on-surface'] ?? '')).toBeGreaterThanOrEqual(7);
    }
  });

  it('respeta el matiz del color elegido', () => {
    const e = esquemaMaterial({ primario: '#c8102e', secundario: '#1f3a93', terciario: null });
    const dh = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
    expect(dh(hexAOklch(e['primary'] ?? '').h, hexAOklch('#c8102e').h)).toBeLessThan(6);
    expect(dh(hexAOklch(e['secondary'] ?? '').h, hexAOklch('#1f3a93').h)).toBeLessThan(6);
  });

  it('colores del logo: sin fondo blanco ni transparente, el más presente primero', () => {
    const logo = imagen(
      ['#ffffff', 5000],
      ['#000000', 3000, 0],
      ['#c8102e', 1500],
      ['#1f3a93', 800],
      ['#c91530', 300],
      ['#ffd100', 200],
    );
    const colores = coloresDominantes(logo);
    expect(colores).toHaveLength(3);
    const h = colores.map((c) => Math.round(hexAOklch(c).h));
    expect(h[0]).toBeCloseTo(Math.round(hexAOklch('#c8102e').h), -1);
    expect(h[1]).toBeCloseTo(Math.round(hexAOklch('#1f3a93').h), -1);
    expect(sugerirPaleta(colores)).toEqual({
      primario: colores[0],
      secundario: colores[1],
      terciario: colores[2],
    });
  });

  it('un logo en negro sugiere su gris; una imagen vacía no sugiere nada', () => {
    const negro = coloresDominantes(imagen(['#ffffff', 900], ['#1a1a1a', 400]));
    expect(negro).toHaveLength(1);
    expect(hexAOklch(negro[0] ?? '').c).toBeLessThan(0.01);
    expect(sugerirPaleta(coloresDominantes(imagen(['#ffffff', 100])))).toBeNull();
  });
});
