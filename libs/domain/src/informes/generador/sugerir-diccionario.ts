import type { DetalleDiccionario } from './diccionario-datos.service.js';

/** Lo que la IA propone para una tabla del diccionario («Completar con IA»). */
export interface SugerenciaDiccionario {
  tabla: { alias: string; descripcion: string; palabrasClaveIa: string };
  campos: Array<{ nombre: string; alias: string; descripcion: string }>;
}

/** Columnas que se envían como máximo (las tablas de Dolibarr no pasan de ~150). */
export const MAX_COLUMNAS_SUGERENCIA = 400;

/**
 * Pedido al modelo: el de iaDicGenerar (generar_diccionario.php), con las palabras clave para la
 * IA además del nombre y la descripción. Solo lleva nombres y tipos de columnas no protegidas.
 */
export function pedidoDiccionario(detalle: DetalleDiccionario): string {
  const lineas = detalle.campos
    .slice(0, MAX_COLUMNAS_SUGERENCIA)
    .map((c) => `- ${c.nombre} (${c.tipo}${c.pk ? '; clave primaria' : ''})`);
  return [
    `Tabla MySQL: \`${detalle.tabla.nombre}\``,
    '',
    'Columnas:',
    ...lineas,
    '',
    'Generá nombres y descripciones en **español colombiano** para esta tabla y cada una de sus columnas.',
    'Reglas:',
    '- El nombre (alias) de cada elemento debe ser CORTO (máx. 50 caracteres), legible para un usuario de negocio (no técnico).',
    '- La descripción debe explicar qué contiene (máx. 180 caracteres).',
    '- Inferí el propósito por el nombre de la tabla y de cada columna. Si el nombre es ambiguo, asumí semántica ERP (Dolibarr).',
    '- Para FKs (fk_*) indicá a qué entidad referencian.',
    '- Para columnas técnicas (tms, fk_user_creat, import_key, etc.) usá nombres estándar.',
    '- palabras_clave: 3 a 8 palabras separadas por coma con que un usuario pediría datos de esta tabla.',
    '',
    'Respondé **solo JSON válido**, sin markdown, sin explicación adicional. Formato exacto:',
    '{"tabla":{"alias":"...","descripcion":"...","palabras_clave":"..."},"columnas":[{"nombre":"col1","alias":"...","descripcion":"..."}]}',
  ].join('\n');
}

const texto = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/**
 * Lee la respuesta del modelo. Solo acepta columnas que existen en la tabla (y no están
 * protegidas); devuelve null si no hay un JSON con la forma pedida.
 */
export function leerSugerencia(
  respuesta: string,
  detalle: DetalleDiccionario,
): SugerenciaDiccionario | null {
  const json = /\{[\s\S]*\}/.exec(respuesta)?.[0];
  if (!json) return null;
  let datos: unknown;
  try {
    datos = JSON.parse(json);
  } catch {
    return null;
  }
  const d = datos as { tabla?: Record<string, unknown>; columnas?: unknown };
  if (!d || typeof d.tabla !== 'object' || d.tabla === null || !Array.isArray(d.columnas)) {
    return null;
  }
  const conocidas = new Set(detalle.campos.map((c) => c.nombre));
  const vistas = new Set<string>();
  const campos: SugerenciaDiccionario['campos'] = [];
  for (const c of d.columnas as Array<Record<string, unknown>>) {
    const nombre = typeof c?.nombre === 'string' ? c.nombre : '';
    if (!conocidas.has(nombre) || vistas.has(nombre)) continue;
    vistas.add(nombre);
    campos.push({ nombre, alias: texto(c.alias, 255), descripcion: texto(c.descripcion, 500) });
  }
  return {
    tabla: {
      alias: texto(d.tabla.alias, 255),
      descripcion: texto(d.tabla.descripcion, 500),
      palabrasClaveIa: texto(d.tabla.palabras_clave, 500),
    },
    campos,
  };
}
