import { z } from 'zod';

/** Clave en llx_user_param (prefijo ERP_WEB_ obligatorio, ver PreferenciasUsuarioService). */
export const CLAVE_PREFERENCIAS_TABLERO = 'ERP_WEB_TABLERO';

/** Lo que el usuario eligió: orden de los widgets y cuáles oculta. */
export interface PreferenciasTablero {
  orden: string[];
  ocultos: string[];
}

const esquemaGuardado = z.object({
  v: z.literal(1),
  orden: z.array(z.string()).max(100),
  ocultos: z.array(z.string()).max(100),
});

/** Lee lo guardado; cualquier valor dañado o de otra versión = sin preferencias (orden por defecto). */
export function leerPreferencias(texto: string | null): PreferenciasTablero | null {
  if (!texto) return null;
  try {
    const r = esquemaGuardado.safeParse(JSON.parse(texto));
    return r.success ? { orden: r.data.orden, ocultos: r.data.ocultos } : null;
  } catch {
    return null;
  }
}

export function escribirPreferencias(p: PreferenciasTablero): string {
  return JSON.stringify({ v: 1, orden: p.orden, ocultos: p.ocultos });
}

/**
 * Orden final de los widgets que el usuario puede ver: primero los de su orden guardado (sin
 * repetidos ni los que ya no puede ver), después los que no estaban en su orden (widgets nuevos o
 * un permiso recién dado) en el orden por defecto. `oculto` marca los que eligió no ver.
 */
export function aplicarPreferencias<C extends string>(
  permitidos: readonly C[],
  preferencias: PreferenciasTablero | null,
): Array<{ clave: C; oculto: boolean }> {
  if (!preferencias) return permitidos.map((clave) => ({ clave, oculto: false }));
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
  return orden.map((clave) => ({ clave, oculto: ocultos.has(clave) }));
}
