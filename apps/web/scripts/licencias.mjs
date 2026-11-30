// Genera src/app/nucleo/licencias.generado.ts (ignorado por git) con las claves de licencia de
// componentes comerciales, antes de compilar, servir o probar. Las claves salen de:
//   1. la variable de entorno SYNCFUSION_LICENSE, o
//   2. el archivo apps/web/.licencias.json (ignorado por git): { "syncfusion": "…" }.
// Sin clave, Syncfusion funciona pero muestra su aviso de versión de prueba.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
let archivo = {};
const ruta = join(raiz, '.licencias.json');
if (existsSync(ruta)) archivo = JSON.parse(readFileSync(ruta, 'utf8'));
const syncfusion = (process.env.SYNCFUSION_LICENSE ?? archivo.syncfusion ?? '').trim();

writeFileSync(
  join(raiz, 'src/app/nucleo/licencias.generado.ts'),
  `// Generado por scripts/licencias.mjs: no editar ni subir a git.\n` +
    `export const LICENCIA_SYNCFUSION = ${JSON.stringify(syncfusion)};\n`,
);
console.log(`licencias: Syncfusion ${syncfusion ? 'con clave' : 'SIN clave (aviso de prueba)'}`);
