import { z } from 'zod';

/** Clave en llx_user_param (prefijo ERP_WEB_ obligatorio, ver PreferenciasUsuarioService). */
export const CLAVE_PREFERENCIAS_TABLERO = 'ERP_WEB_TABLERO';

export type Ancho = 1 | 2 | 3;

/**
 * Colores que el usuario puede elegir para un panel (la paleta del tablero, validada en contraste;
 * el valor en hexadecimal lo pone el frontend). Sin elección, cada panel usa el de su área.
 */
export const COLORES_TABLERO = [
  'azul',
  'violeta',
  'turquesa',
  'verde',
  'naranja',
  'magenta',
  'ocre',
  'petroleo',
  'gris',
] as const;
export type ColorTablero = (typeof COLORES_TABLERO)[number];
const esColor = (v: string): v is ColorTablero =>
  (COLORES_TABLERO as readonly string[]).includes(v);

/** Lo que el usuario eligió: orden, ocultos, contraídos (solo el título), ancho y color. */
export interface PreferenciasTablero {
  orden: string[];
  ocultos: string[];
  contraidos: string[];
  /** Ancho elegido por el usuario; los que no están usan el del widget. */
  anchos: Record<string, Ancho>;
  /** Color elegido por el usuario; los que no están usan el de su área. */
  colores: Record<string, ColorTablero>;
}

const ancho = z.union([z.literal(1), z.literal(2), z.literal(3)]);

// `contraidos`, `anchos` y `colores` llegaron después: lo guardado antes (sin ellos) sigue sirviendo.
const esquemaGuardado = z.object({
  v: z.literal(1),
  orden: z.array(z.string()).max(100),
  ocultos: z.array(z.string()).max(100),
  contraidos: z.array(z.string()).max(100).default([]),
  anchos: z.record(z.string(), ancho).default({}),
  colores: z.record(z.string(), z.string()).default({}),
});

/** Lee lo guardado; cualquier valor dañado o de otra versión = sin preferencias (orden por defecto). */
export function leerPreferencias(texto: string | null): PreferenciasTablero | null {
  if (!texto) return null;
  try {
    const r = esquemaGuardado.safeParse(JSON.parse(texto));
    if (!r.success) return null;
    const { orden, ocultos, contraidos, anchos } = r.data;
    // Un color que ya no está en la paleta se descarta (el panel vuelve al de su área).
    const colores = Object.fromEntries(
      Object.entries(r.data.colores).filter((e): e is [string, ColorTablero] => esColor(e[1])),
    );
    return { orden, ocultos, contraidos, anchos, colores };
  } catch {
    return null;
  }
}

export function escribirPreferencias(p: PreferenciasTablero): string {
  return JSON.stringify({ v: 1, ...p });
}

export interface WidgetAplicado<C extends string> {
  clave: C;
  oculto: boolean;
  contraido: boolean;
  /** Ancho elegido por el usuario, si cambió el del widget. */
  ancho: Ancho | null;
  /** Color elegido por el usuario, si cambió el de su área. */
  color: ColorTablero | null;
}

/**
 * Orden final de los widgets que el usuario puede ver: primero los de su orden guardado (sin
 * repetidos ni los que ya no puede ver), después los que no estaban en su orden (widgets nuevos o
 * un permiso recién dado) en el orden por defecto. Marca ocultos y contraídos, ancho y color.
 */
export function aplicarPreferencias<C extends string>(
  permitidos: readonly C[],
  preferencias: PreferenciasTablero | null,
): Array<WidgetAplicado<C>> {
  if (!preferencias) {
    return permitidos.map((clave) => ({
      clave,
      oculto: false,
      contraido: false,
      ancho: null,
      color: null,
    }));
  }
  const permitido = new Set<string>(permitidos);
  const vistos = new Set<string>();
  const orden: C[] = [];
  for (const clave of preferencias.orden) {
    if (permitido.has(clave) && !vistos.has(clave)) {
      vistos.add(clave);
      orden.push(clave as C);
    }
  }
  for (const clave of permitidos) if (!vistos.has(clave)) orden.push(clave);
  const ocultos = new Set(preferencias.ocultos);
  const contraidos = new Set(preferencias.contraidos);
  return orden.map((clave) => ({
    clave,
    oculto: ocultos.has(clave),
    contraido: contraidos.has(clave),
    ancho: preferencias.anchos[clave] ?? null,
    color: preferencias.colores[clave] ?? null,
  }));
}
