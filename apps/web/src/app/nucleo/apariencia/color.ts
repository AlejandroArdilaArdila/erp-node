/**
 * Colores de la interfaz sin dependencias: conversión sRGB ↔ OKLab/OKLCH (Björn Ottosson), paletas
 * de tonos al estilo Material 3 (tono = luminosidad L* de 0 a 100) y extracción de los colores
 * dominantes de una imagen (el logo de la empresa).
 */

export interface Oklch {
  l: number;
  c: number;
  /** Grados, 0–360. */
  h: number;
}
type Rgb = [number, number, number];

const aLineal = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const aGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexARgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) throw new Error(`Color inválido: ${hex}`);
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbAHex([r, g, b]: Rgb): string {
  const c = (x: number) =>
    Math.round(Math.min(255, Math.max(0, x)))
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** sRGB 0–255 → OKLCH. */
export function rgbAOklch([r8, g8, b8]: Rgb): Oklch {
  const r = aLineal(r8 / 255);
  const g = aLineal(g8 / 255);
  const b = aLineal(b8 / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
}

export const hexAOklch = (hex: string) => rgbAOklch(hexARgb(hex));

/** OKLCH → sRGB lineal sin recortar (puede salirse de 0–1). */
function oklchALineal({ l: L, c, h }: Oklch): Rgb {
  const rad = (h * Math.PI) / 180;
  const A = c * Math.cos(rad);
  const B = c * Math.sin(rad);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const enGama = (x: Rgb) => x.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH → hex; si el color no cabe en sRGB se baja el croma (conserva luz y matiz). */
export function oklchAHex(color: Oklch): string {
  let c = color.c;
  if (!enGama(oklchALineal({ ...color, c }))) {
    let bajo = 0;
    let alto = c;
    for (let i = 0; i < 24; i++) {
      const medio = (bajo + alto) / 2;
      if (enGama(oklchALineal({ ...color, c: medio }))) bajo = medio;
      else alto = medio;
    }
    c = bajo;
  }
  const lin = oklchALineal({ ...color, c });
  return rgbAHex(lin.map((v) => aGamma(Math.min(1, Math.max(0, v))) * 255) as Rgb);
}

/** Tono de Material (L* de CIELAB, 0–100) → luz de OKLab (exacto para grises). */
export function tonoALuz(tono: number): number {
  const t = Math.min(100, Math.max(0, tono));
  const y = t > 8 ? ((t + 16) / 116) ** 3 : t / 903.2962962;
  return Math.cbrt(y);
}

/** Paleta de tonos de un matiz y croma: tono (0–100) → hex. */
export type Paleta = (tono: number) => string;

export function paleta(h: number, c: number): Paleta {
  return (tono) => oklchAHex({ l: tonoALuz(tono), c: Math.min(c, cromaMaximo(tono)), h });
}

/**
 * Croma máximo por tono: los tonos claros (contenedores, fondos de selección) quedan suaves, como
 * en Material 3; sin esto un verde o amarillo de logo da contenedores chillones. Los tonos medios
 * y oscuros conservan el color de marca.
 */
function cromaMaximo(tono: number): number {
  if (tono >= 95) return 0.025;
  if (tono >= 88) return 0.06;
  if (tono >= 78) return 0.1;
  return Infinity;
}

/** Paleta de la interfaz: principal y, opcionales, secundario y terciario (#rrggbb). */
export interface PaletaInterfaz {
  primario: string;
  secundario: string | null;
  terciario: string | null;
}

const limitar = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

/**
 * Las cinco paletas del esquema (como el "tonal spot" de Material 3): principal con el matiz y el
 * croma del color; secundario y terciario elegidos o, si no, derivados (secundario apagado del
 * mismo matiz, terciario 60° más allá); neutros con un toque del matiz principal.
 */
export function paletasDe(p: PaletaInterfaz) {
  const base = hexAOklch(p.primario);
  const croma = limitar(base.c, 0.03, 0.2);
  const de = (hex: string | null, h: number, c: number) => {
    if (!hex) return paleta(h, c);
    const x = hexAOklch(hex);
    return paleta(x.h, limitar(x.c, 0.02, 0.2));
  };
  return {
    primario: paleta(base.h, croma),
    secundario: de(p.secundario, base.h, Math.min(croma * 0.35, 0.05)),
    terciario: de(p.terciario, (base.h + 60) % 360, croma * 0.6),
    neutro: paleta(base.h, Math.min(croma * 0.05, 0.008)),
    neutroVariante: paleta(base.h, Math.min(croma * 0.12, 0.018)),
  };
}

/**
 * Roles de color del tema claro de Angular Material (--mat-sys-*) con el tono de cada paleta que
 * usa Material 3 (los mismos del tema compilado: principal 40, contenedor 90, texto sobre
 * contenedor 30, superficie 98…). El error se deja como está.
 */
export function esquemaMaterial(p: PaletaInterfaz): Record<string, string> {
  const x = paletasDe(p);
  const r: Record<string, string> = {};
  for (const [nombre, pal] of [
    ['primary', x.primario],
    ['secondary', x.secundario],
    ['tertiary', x.terciario],
  ] as const) {
    r[nombre] = pal(40);
    r[`on-${nombre}`] = pal(100);
    r[`${nombre}-container`] = pal(90);
    r[`on-${nombre}-container`] = pal(30);
    r[`${nombre}-fixed`] = pal(90);
    r[`${nombre}-fixed-dim`] = pal(80);
    r[`on-${nombre}-fixed`] = pal(10);
    r[`on-${nombre}-fixed-variant`] = pal(30);
  }
  const n = x.neutro;
  const v = x.neutroVariante;
  Object.assign(r, {
    'inverse-primary': x.primario(80),
    'surface-tint': x.primario(40),
    background: n(98),
    'on-background': n(10),
    surface: n(98),
    'surface-bright': n(98),
    'surface-dim': n(87),
    'surface-container-lowest': n(100),
    'surface-container-low': n(96),
    'surface-container': n(94),
    'surface-container-high': n(92),
    'surface-container-highest': n(90),
    'on-surface': n(10),
    'inverse-surface': n(20),
    'inverse-on-surface': n(95),
    'surface-variant': v(90),
    'on-surface-variant': v(30),
    outline: v(50),
    'outline-variant': v(80),
  });
  return r;
}

/** Roles de Syncfusion (tema Material 3: --color-sf-* como "r, g, b") desde los de Material. */
export const ROLES_SYNCFUSION: Record<string, string> = {
  primary: 'primary',
  'on-primary': 'on-primary',
  'primary-container': 'primary-container',
  'on-primary-container': 'on-primary-container',
  secondary: 'secondary',
  'on-secondary': 'on-secondary',
  'secondary-container': 'secondary-container',
  'on-secondary-container': 'on-secondary-container',
  tertiary: 'tertiary',
  'on-tertiary': 'on-tertiary',
  'tertiary-container': 'tertiary-container',
  'on-tertiary-container': 'on-tertiary-container',
  // Así se llama en el tema de Syncfusion (sin la "r").
  'on-tertiary-containe': 'on-tertiary-container',
  'inverse-primary': 'inverse-primary',
  surface: 'surface',
  'on-surface': 'on-surface',
  'surface-variant': 'surface-variant',
  'on-surface-variant': 'on-surface-variant',
  'inverse-surface': 'inverse-surface',
  'inverse-on-surface': 'inverse-on-surface',
  'on-background': 'on-background',
  outline: 'outline',
  'outline-variant': 'outline-variant',
  'surface-tint-color': 'surface-tint',
};

export const tripleta = (hex: string) => hexARgb(hex).join(', ');

/**
 * Colores dominantes de una imagen (RGBA de un canvas): sin transparencias ni el blanco del fondo,
 * agrupados por matiz y ordenados por presencia y viveza. Si la imagen es casi toda gris u oscura,
 * se agrega su gris más oscuro (logos en negro).
 */
export function coloresDominantes(datos: ArrayLike<number>, maximo = 6): string[] {
  const grupos = new Map<number, { n: number; l: number; a: number; b: number }>();
  let opacos = 0;
  let grises = 0;
  const gris = { n: 0, l: 0 };
  for (let i = 0; i + 3 < datos.length; i += 4) {
    if ((datos[i + 3] ?? 0) < 200) continue;
    const x = rgbAOklch([datos[i] ?? 0, datos[i + 1] ?? 0, datos[i + 2] ?? 0]);
    if (x.l > 0.95 && x.c < 0.03) continue; // fondo blanco
    opacos++;
    if (x.c < 0.045) {
      grises++;
      if (x.l < 0.6) {
        gris.n++;
        gris.l += x.l;
      }
      continue;
    }
    const clave = Math.floor(x.h / 15);
    const g = grupos.get(clave) ?? { n: 0, l: 0, a: 0, b: 0 };
    const rad = (x.h * Math.PI) / 180;
    g.n++;
    g.l += x.l;
    g.a += x.c * Math.cos(rad);
    g.b += x.c * Math.sin(rad);
    grupos.set(clave, g);
  }
  const candidatos = [...grupos.values()]
    .map((g) => {
      const a = g.a / g.n;
      const b = g.b / g.n;
      const c = Math.hypot(a, b);
      let h = (Math.atan2(b, a) * 180) / Math.PI;
      if (h < 0) h += 360;
      return { color: { l: g.l / g.n, c, h }, puntaje: g.n * (0.15 + c), n: g.n };
    })
    // Un matiz que casi no aparece (bordes, antialias) no cuenta.
    .filter((x) => x.n >= Math.max(3, opacos * 0.01))
    .sort((x, y) => y.puntaje - x.puntaje);
  const elegidos: Oklch[] = [];
  for (const k of candidatos) {
    const parecido = elegidos.some((e) => {
      const dh = Math.abs(e.h - k.color.h);
      return Math.min(dh, 360 - dh) < 25 && Math.abs(e.l - k.color.l) < 0.15;
    });
    if (!parecido) elegidos.push(k.color);
    if (elegidos.length >= maximo) break;
  }
  const r = elegidos.map(oklchAHex);
  if (gris.n > 0 && grises >= opacos * 0.1 && r.length < maximo) {
    r.push(oklchAHex({ l: gris.l / gris.n, c: 0, h: 0 }));
  }
  return r;
}

/** Sugerencia desde los colores del logo: el primero de principal, los siguientes de apoyo. */
export function sugerirPaleta(colores: string[]): PaletaInterfaz | null {
  const [primario, secundario, terciario] = colores;
  if (!primario) return null;
  return { primario, secundario: secundario ?? null, terciario: terciario ?? null };
}
