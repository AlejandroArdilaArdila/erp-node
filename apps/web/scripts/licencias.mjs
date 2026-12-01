// Genera src/app/nucleo/licencias.generado.ts (ignorado por git) con las claves de licencia de
// componentes comerciales, antes de compilar, servir o probar. Las claves salen de (en orden):
//   1. la variable de entorno SYNCFUSION_LICENSE o SYNCFUSION_API_KEY;
//   2. SYNCFUSION_API_KEY (o SYNCFUSION_LICENSE) del .env de la raíz del repositorio (fuera de git);
//   3. el archivo apps/web/.licencias.json (ignorado por git): { "syncfusion": "…" }.
// La clave nunca se imprime.
// Sin clave, Syncfusion funciona pero muestra su aviso de versión de prueba.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
let archivo = {};
const ruta = join(raiz, '.licencias.json');
if (existsSync(ruta)) archivo = JSON.parse(readFileSync(ruta, 'utf8'));

/** Valor de una variable del .env de la raíz (formato CLAVE=valor, con o sin comillas). */
function delEnv(nombres) {
  const env = join(raiz, '..', '..', '.env');
  if (!existsSync(env)) return undefined;
  for (const linea of readFileSync(env, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(linea);
    if (!m || !nombres.includes(m[1])) continue;
    const valor = m[2].replace(/^(['"])(.*)\1$/, '$2').trim();
    if (valor) return valor;
  }
  return undefined;
}

const syncfusion = (
  process.env.SYNCFUSION_LICENSE ??
  process.env.SYNCFUSION_API_KEY ??
  delEnv(['SYNCFUSION_API_KEY', 'SYNCFUSION_LICENSE']) ??
  archivo.syncfusion ??
  ''
).trim();

writeFileSync(
  join(raiz, 'src/app/nucleo/licencias.generado.ts'),
  `// Generado por scripts/licencias.mjs: no editar ni subir a git.\n` +
    `export const LICENCIA_SYNCFUSION = ${JSON.stringify(syncfusion)};\n`,
);
console.log(`licencias: Syncfusion ${syncfusion ? 'con clave' : 'SIN clave (aviso de prueba)'}`);
