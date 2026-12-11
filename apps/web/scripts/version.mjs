// Genera src/app/nucleo/version.generado.ts (ignorado por git) con la versión del software que se
// muestra al pie del menú: la de package.json de la raíz, el commit y la fecha de compilación
// (hora local). Corre antes de compilar, servir o probar, como scripts/licencias.mjs.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(raiz, '..', '..', 'package.json'), 'utf8'));
let commit = '';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: raiz,
    encoding: 'utf8',
  }).trim();
} catch {
  // Sin git (p. ej. un paquete copiado): solo la versión y la fecha.
}
const d = new Date();
const dos = (n) => String(n).padStart(2, '0');
const fecha = `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;

writeFileSync(
  join(raiz, 'src', 'app', 'nucleo', 'version.generado.ts'),
  `// Generado por scripts/version.mjs: no editar ni subir a git.
export const VERSION_ERP = ${JSON.stringify(version)};
export const COMMIT_ERP = ${JSON.stringify(commit)};
export const FECHA_COMPILACION = ${JSON.stringify(fecha)};
`,
);
