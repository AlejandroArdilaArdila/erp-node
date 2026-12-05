/**
 * Genera libs/dolibarr/src/permisos/catalogo-permisos.datos.ts: los nombres en español de los
 * permisos (`Permission<id>`) y de los módulos (`Module<numero>Name`) tal como los muestra
 * Dolibarr en la ficha de permisos, leídos de sus archivos de idioma y descriptores de módulos.
 *
 *   node sql/diagnostico/generar-catalogo-permisos.mjs /ruta/a/dolibarr/htdocs
 *
 * Idiomas en orden de preferencia: es_CO, es_ES, en_US (como Translate de Dolibarr con
 * MAIN_LANG_DEFAULT = es_CO). Solo lectura de archivos; no toca la base. Repetir si se actualiza
 * Dolibarr o se instala un módulo nuevo.
 */
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const htdocs = process.argv[2];
if (!htdocs || !existsSync(join(htdocs, 'core/modules'))) {
  console.error('Uso: node generar-catalogo-permisos.mjs /ruta/a/dolibarr/htdocs');
  process.exit(1);
}
const IDIOMAS = ['es_CO', 'es_ES', 'en_US'];

/** Directorios de idioma: el estándar y los de cada módulo propio. */
const raices = [join(htdocs, 'langs')];
const custom = join(htdocs, 'custom');
if (existsSync(custom)) {
  for (const m of readdirSync(custom))
    if (existsSync(join(custom, m, 'langs'))) raices.push(join(custom, m, 'langs'));
}

/** clave → texto, el primer idioma que la tenga gana. */
const textos = new Map();
for (const idioma of [...IDIOMAS].reverse()) {
  for (const raiz of raices) {
    const dir = join(raiz, idioma);
    if (!existsSync(dir)) continue;
    for (const archivo of readdirSync(dir).filter((f) => f.endsWith('.lang'))) {
      for (const linea of readFileSync(join(dir, archivo), 'utf8').split(/\r?\n/)) {
        const m = /^(Permission\d+|Module\d+Name)\s*=\s*(.+)$/.exec(linea);
        if (m) textos.set(m[1], m[2].trim());
      }
    }
  }
}

/** Descriptores: rights_class → número, nombre y familia. */
const descriptores = [];
const buscar = (dir) => {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir))
    if (/^mod.+\.class\.php$/.test(f)) descriptores.push(join(dir, f));
};
buscar(join(htdocs, 'core/modules'));
if (existsSync(custom))
  for (const m of readdirSync(custom)) buscar(join(custom, m, 'core/modules'));

const modulos = {};
for (const archivo of descriptores) {
  const php = readFileSync(archivo, 'utf8');
  const valor = (campo) =>
    new RegExp(`\\$this->${campo}\\s*=\\s*(['"]?)([^'";]*)\\1\\s*;`).exec(php)?.[2];
  const clase = /class\s+mod(\w+)\s+extends/.exec(php)?.[1];
  const numero = valor('numero');
  if (!clase || numero === undefined) continue;
  const nombreFijo = valor('name');
  const nombre = nombreFijo && !nombreFijo.includes('(') ? nombreFijo : clase;
  const rightsClass = valor('rights_class') ?? nombre.toLowerCase();
  const traducido = textos.get(`Module${numero}Name`);
  modulos[rightsClass] = { nombre: traducido ?? nombre, numero: Number(numero) || 0 };
}

const permisos = {};
for (const [k, v] of textos)
  if (k.startsWith('Permission')) permisos[k.slice('Permission'.length)] = v;

const salida = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../libs/dolibarr/src/permisos/catalogo-permisos.datos.ts',
);
const ordenado = (o) =>
  Object.fromEntries(
    Object.entries(o).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true })),
  );
const cuerpo = JSON.stringify(
  { modulos: ordenado(modulos), permisos: ordenado(permisos) },
  null,
  2,
);
writeFileSync(
  salida,
  `// Generado por sql/diagnostico/generar-catalogo-permisos.mjs a partir de los archivos de idioma y\n` +
    `// los descriptores de módulos de Dolibarr. No editar a mano: volver a generar.\n` +
    `export const CATALOGO_PERMISOS: {\n  modulos: Record<string, { nombre: string; numero: number }>;\n  permisos: Record<string, string>;\n} = ${cuerpo};\n`,
);
console.log(
  `modulos: ${Object.keys(modulos).length}, permisos: ${Object.keys(permisos).length} → ${salida}`,
);
