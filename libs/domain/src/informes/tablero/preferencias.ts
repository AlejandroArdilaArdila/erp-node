import { z } from 'zod';

/** Clave en llx_user_param (prefijo ERP_WEB_ obligatorio, ver PreferenciasUsuarioService). */
export const CLAVE_PREFERENCIAS_TABLERO = 'ERP_WEB_TABLERO';

export type Ancho = 1 | 2 | 3;

/** Lo que el usuario eligió: orden, ocultos, contraídos (solo el título) y ancho de cada widget. */
export interface PreferenciasTablero {
  orden: string[];
  ocultos: string[];
  contraidos: string[];
  /** Ancho elegido por el usuario; los que no están usan el del widget. */
  anchos: Record<string, Ancho>;
}

const ancho = z.union([z.literal(1), z.literal(2), z.literal(3)]);

// `contraidos` y `anchos` llegaron después: lo guardado antes (sin ellos) sigue sirviendo.
const esquemaGuardado = z.object({
  v: z.literal(1),
  orden: z.array(z.string()).max(100),
  ocultos: z.array(z.string()).max(100),
  contraidos: z.array(z.string()).max(100).default([]),
  anchos: z.record(z.string(), ancho).default({}),
});

/** Lee lo guardado; cualquier valor dañado o de otra versión = sin preferencias (orden por defecto). */
export function leerPreferencias(texto: string | null): PreferenciasTablero | null {
  if (!texto) return null;
  try {
    const r = esquemaGuardado.safeParse(JSON.parse(texto));
    if (!r.success) return null;
    const { orden, ocultos, contraidos, anchos } = r.data;
    return { orden, ocultos, contraidos, anchos };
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
}

/**
 * Orden final de los widgets que el usuario puede ver: primero los de su orden guardado (sin
 * repetidos ni los que ya no puede ver), después los que no estaban en su orden (widgets nuevos o
 * un permiso recién dado) en el orden por defecto. Marca los ocultos y contraídos y su ancho.
 */
export function aplicarPreferencias<C extends string>(
  permitidos: readonly C[],
  preferencias: PreferenciasTablero | null,
): Array<WidgetAplicado<C>> {
  if (!preferencias) {
    return permitidos.map((clave) => ({ clave, oculto: false, contraido: false, ancho: null }));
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
  }));
}
