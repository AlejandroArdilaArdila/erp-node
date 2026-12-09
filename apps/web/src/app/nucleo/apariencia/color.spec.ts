import {
  coloresDominantes,
  completarPaleta,
  contraste,
  esquemaMaterial,
  hexAOklch,
  oklchAHex,
  sugerirPaleta,
  sugerirPaletas,
  saludMargen,
  textoSobre,
  tonoALuz,
  umbralesMargen,
  variablesIndicadores,
  variablesZonas,
} from './color';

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
    expect(sugerirPaleta(colores)).toEqual(
      completarPaleta({
        primario: colores[0] ?? '',
        secundario: colores[1],
        terciario: colores[2],
      }),
    );
  });

  it('un logo en negro sugiere su gris; una imagen vacía no sugiere nada', () => {
    const negro = coloresDominantes(imagen(['#ffffff', 900], ['#1a1a1a', 400]));
    expect(negro).toHaveLength(1);
    expect(hexAOklch(negro[0] ?? '').c).toBeLessThan(0.01);
    expect(sugerirPaleta(coloresDominantes(imagen(['#ffffff', 100])))).toBeNull();
  });

  it('contraste WCAG: blanco/negro 21; texto sobre fondos oscuros blanco y sobre claros, oscuro del matiz', () => {
    expect(contraste('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(textoSobre('#064e3b')).toBe('#ffffff');
    expect(textoSobre('#0f172a')).toBe('#ffffff');
    const sobreIndigo = textoSobre('#eef2ff');
    expect(contraste(sobreIndigo, '#eef2ff')).toBeGreaterThanOrEqual(4.5);
    const h = hexAOklch(sobreIndigo).h;
    expect(Math.abs(h - hexAOklch('#eef2ff').h)).toBeLessThan(15);
    expect(textoSobre('#ffffff')).toBe('#1f2937');
    for (const fondo of ['#dcfce7', '#fee2e2', '#16a34a', '#2563eb', '#f59e0b']) {
      expect(contraste(textoSobre(fondo), fondo)).toBeGreaterThanOrEqual(3);
    }
  });

  it('zonas: solo las elegidas ponen variables; el menú oscuro lleva texto claro y acento claro', () => {
    expect(variablesZonas(completarPaleta({ primario: '#059669' }))).toEqual({});
    const v = variablesZonas(
      completarPaleta({
        primario: '#059669',
        menu: '#064e3b',
        barra: '#ffffff',
        seleccion: '#d1fae5',
        insignia: '#eef2ff',
        accion: '#16a34a',
        negativo: '#dc2626',
      }),
    );
    expect(v['--erp-menu-fondo']).toBe('#064e3b');
    expect(v['--erp-menu-texto-fuerte']).toBe('#ffffff');
    expect(contraste(v['--erp-menu-acento'] ?? '', '#064e3b')).toBeGreaterThanOrEqual(3);
    expect(v['--erp-barra-texto']).toBe('#1f2937');
    expect(contraste(v['--erp-barra-marca'] ?? '', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(v['--erp-seleccion-fondo']).toBe('#d1fae5');
    expect(v['--mat-button-filled-container-color']).toBe('#16a34a');
    expect(v['--mat-button-filled-label-text-color']).toBe('#ffffff');
    expect(v['--erp-negativo']).toBe('#dc2626');
  });

  it('paletas sugeridas: cuatro por color principal (clara, menú oscuro, pizarra, barra), todas legibles', () => {
    const p = sugerirPaletas(['#c8102e', '#1f3a93', '#16a34a']);
    expect(p).toHaveLength(8);
    expect(p.map((x) => x.paleta.primario)).toEqual([
      ...Array(4).fill('#c8102e'),
      ...Array(4).fill('#1f3a93'),
    ]);
    const pizarra = p[2]?.paleta;
    expect(pizarra).toMatchObject({ menu: '#0f172a', barra: '#ffffff', insignia: '#eef2ff' });
    // Verde del logo como llamada a la acción.
    expect(pizarra?.accion).toBe('#16a34a');
    expect(p[0]?.paleta.menu).toBeNull();
    for (const { paleta } of p) {
      if (paleta.menu) expect(contraste(paleta.menu, '#ffffff')).toBeGreaterThanOrEqual(7);
      if (paleta.barra) {
        expect(contraste(textoSobre(paleta.barra), paleta.barra)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contraste(textoSobre(paleta.seleccion ?? ''), paleta.seleccion ?? '')).toBeGreaterThan(
        7,
      );
    }
    // Un logo solo gris: una sola base; sin colores, nada.
    expect(sugerirPaletas(['#333333'])).toHaveLength(4);
    expect(sugerirPaletas([])).toEqual([]);
  });

  it('salud del margen: > 12 alto, < 8 bajo, entre ambos (incluidos) estándar; umbrales propios', () => {
    expect([15, 12.01, 12, 10, 8, 7.99, -3].map((x) => saludMargen(x))).toEqual([
      'alto',
      'alto',
      'medio',
      'medio',
      'medio',
      'bajo',
      'bajo',
    ]);
    const u = umbralesMargen(completarPaleta({ primario: '#000000', umbralMargenAlto: 20 }));
    expect(u).toEqual({ alto: 20, bajo: 8 });
    expect(saludMargen(15, u)).toBe('medio');
    expect(umbralesMargen(null)).toEqual({ alto: 12, bajo: 8 });
  });

  it('indicadores: siempre con valor (de fábrica o elegido) y texto legible sobre el semáforo', () => {
    const fabrica = variablesIndicadores(null);
    expect(fabrica['--erp-sube-fondo']).toBe('#fee2e2');
    expect(fabrica['--erp-baja-fondo']).toBe('#dcfce7');
    expect(fabrica['--erp-enlace']).toBe('#2563eb');
    for (const k of ['sube', 'baja', 'igual']) {
      const fondo = fabrica[`--erp-${k}-fondo`] ?? '';
      expect(contraste(fabrica[`--erp-${k}-texto`] ?? '', fondo)).toBeGreaterThanOrEqual(4.5);
    }
    for (const t of ['factura-venta', 'factura-compra', 'nota-credito', 'documento-soporte', 'anticipo']) {
      const fondo = fabrica[`--erp-doc-${t}-fondo`] ?? '';
      expect(contraste(fabrica[`--erp-doc-${t}-texto`] ?? '', fondo)).toBeGreaterThanOrEqual(4.5);
    }
    const propia = variablesIndicadores(
      completarPaleta({ primario: '#000000', docNotaCredito: '#ea580c', sube: '#b91c1c' }),
    );
    expect(propia['--erp-doc-nota-credito']).toBe('#ea580c');
    expect(propia['--erp-sube-texto']).toBe('#ffffff');
  });
});
