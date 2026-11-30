/**
 * Mapa de las tablas de la base legado (fase 0): tamaño, quién las usa (apipos
 * directo o a través de sus procedimientos, erp-node) y quién las escribe.
 * Solo lee information_schema y el código. Escribe:
 *   docs/esquema-legado/mapa-tablas.md      (resumen y tabla por tabla)
 *   .introspeccion-legado/esquema.json      (columnas, índices y llaves; referencia, fuera de git)
 *
 *   LEGACY_DB_NAME=mercaboy MYSQL_SOCKET=/var/lib/mysql/mysql.sock \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/mapa-tablas.mts
 *   npx prettier --write docs/esquema-legado/mapa-tablas.md
 * (con un usuario que pueda leer la definición de los procedimientos).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } = await import('node:fs');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');

const env = process.env;
const BASE = env.LEGACY_DB_NAME ?? '';
const APIPOS = '/var/www/erp-mercaboy/apipos';
const ERP = '/var/www/erp-node';
const db = createPool({
  ...(env.MYSQL_SOCKET
    ? { socketPath: env.MYSQL_SOCKET }
    : { host: env.LEGACY_DB_HOST, port: Number(env.LEGACY_DB_PORT ?? 3306) }),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: BASE,
  connectionLimit: 2,
});
type Fila = Record<string, unknown>;
const consulta = async (sql: string, v: unknown[] = []) =>
  ((await db.query(sql, v)) as unknown as [Fila[]])[0];

/** Todos los archivos de código bajo `dir` (sin vendor/node_modules). */
function archivos(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    if (['vendor', 'node_modules', '.git', 'dist', 'storage', 'bootstrap'].includes(n)) continue;
    const r = join(dir, n);
    const st = statSync(r);
    if (st.isDirectory()) out.push(...archivos(r, ext));
    else if (ext.test(n)) out.push(r);
  }
  return out;
}
const leer = (fs: string[]) => fs.map((f) => readFileSync(f, 'utf8')).join('\n');
/** Sin líneas de comentario: para buscar los procedimientos que el código LLAMA (no los que menciona). */
const sinComentarios = (codigo: string) =>
  codigo
    .split('\n')
    .filter((l) => !/^\s*(\*|\/\/|#|\/\*)/.test(l))
    .join('\n');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ─── Base ─────────────────────────────────────────────────────────────────
const tablas = await consulta(
  `SELECT TABLE_NAME AS t, IFNULL(TABLE_ROWS, 0) AS filas, ROUND((DATA_LENGTH + INDEX_LENGTH) / 1048576, 1) AS mb
     FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME`,
  [BASE],
);
const rutinas = await consulta(
  `SELECT ROUTINE_NAME AS n, ROUTINE_DEFINITION AS d FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?`,
  [BASE],
);
const defs = new Map(rutinas.map((r) => [String(r.n), String(r.d ?? '')]));
const sinDefinicion = rutinas.filter((r) => r.d === null).length;

/** Procedimientos alcanzables desde `inicio` (llamadas y funciones dentro de cada uno). */
function alcanzables(inicio: Iterable<string>): Set<string> {
  const vistos = new Set<string>();
  const pila = [...inicio].filter((n) => defs.has(n));
  while (pila.length) {
    const n = pila.pop()!;
    if (vistos.has(n)) continue;
    vistos.add(n);
    for (const m of defs.get(n)!.matchAll(/\b((?:sp|fn)_[a-z0-9_]+)/gi)) {
      if (defs.has(m[1]) && !vistos.has(m[1])) pila.push(m[1]);
    }
  }
  return vistos;
}
const ESCRITURA = (t: string) =>
  new RegExp(
    `(INSERT\\s+(IGNORE\\s+)?INTO|REPLACE\\s+INTO|UPDATE|DELETE\\s+(\\w+\\s+)?FROM)\\s+\`?${esc(t)}\\b`,
    'i',
  );

// ─── apipos ───────────────────────────────────────────────────────────────
/**
 * El panel web de apipos (routes/web.php, app/Http/Controllers/Panel y los servicios que solo
 * usa él) está apagado (APP_PANEL_ENABLED; sin visitas en los registros de Apache): se mide aparte.
 */
const esPanel = (f: string) =>
  f.includes('/Controllers/Panel/') || f.endsWith('/PerfilUsuarioService.php');
/** Sin las anotaciones de Swagger (`OA\\…`): sus textos mencionan tablas sin usarlas. */
const sinSwagger = (codigo: string) =>
  codigo
    .split('\n')
    .filter((l) => !/OA\\/.test(l))
    .join('\n');
const fuentesApipos = archivos(APIPOS, /\.php$/).filter((f) => !f.includes('/wss/'));
const codigoApipos = sinSwagger(leer(fuentesApipos.filter((f) => !esPanel(f))));
const codigoPanel = sinSwagger(leer(fuentesApipos.filter(esPanel)));
const codigoWss = leer(archivos(`${APIPOS}/wss`, /^index\.js$/));
const spApipos = alcanzables(
  [...sinComentarios(codigoApipos).matchAll(/\b(sp_[a-z0-9_]+)/g)].map((m) => m[1]),
);
function usoApipos(t: string, codigo = codigoApipos): boolean {
  const corto = t.replace(/^llx_/, '');
  const c = esc(corto);
  return [
    new RegExp(`\\b${esc(t)}\\b`),
    new RegExp(`\\$table\\s*=\\s*['"]${c}['"]`),
    new RegExp(
      `(table|from|join|leftJoin|rightJoin|crossJoin|into)\\(\\s*['"]${c}( as \\w+)?['"]`,
      'i',
    ),
    new RegExp(`\\{?\\$(prefijo|prefix|p|pre)\\}?(['"]\\s*\\.\\s*['"])?${c}\\b`),
    new RegExp(`\\.\\s*\\$(prefijo|prefix|p)\\s*\\.\\s*['"]${c}\\b`),
  ].some((re) => re.test(codigo));
}

// ─── erp-node ─────────────────────────────────────────────────────────────
const codigoErp = leer(archivos(`${ERP}/libs`, /\.ts$/).filter((f) => !f.endsWith('.spec.ts')));
const esquemaErp = new Map<string, string>(); // variable drizzle → tabla
for (const f of archivos(`${ERP}/libs/database/src/legacy/schema`, /\.ts$/)) {
  for (const m of readFileSync(f, 'utf8').matchAll(
    /export const (\w+) = tablaLegado\('([a-z0-9_]+)'/g,
  )) {
    esquemaErp.set(m[1], `llx_${m[2]}`);
  }
}
const spErp = alcanzables(
  [...sinComentarios(codigoErp).matchAll(/\b(sp_[a-z0-9_]+)/g)].map((m) => m[1]),
);
function usoErp(t: string): { lee: boolean; escribe: boolean } {
  const corto = esc(t.replace(/^llx_/, ''));
  const vars = [...esquemaErp].filter(([, tabla]) => tabla === t).map(([v]) => v);
  const lee =
    new RegExp(`\\b${esc(t)}\\b|\\$\\{P\\}${corto}\\b|['"\`]${corto}['"\`]`).test(codigoErp) ||
    vars.some((v) => new RegExp(`\\b${v}\\b`).test(codigoErp.replace(/tablaLegado\([^)]*\)/g, '')));
  const escribe =
    new RegExp(
      `(INSERT\\s+(IGNORE\\s+)?INTO|REPLACE\\s+INTO|UPDATE|DELETE\\s+(\\w+\\s+)?FROM)\\s+(\\$\\{P\\}${corto}|${esc(t)}|\\$\\{t\\(['"]${corto}['"]\\)\\})`,
      'i',
    ).test(codigoErp) ||
    vars.some((v) => new RegExp(`\\.(insert|update|delete)\\(\\s*${v}\\b`).test(codigoErp));
  return { lee, escribe };
}

// ─── Mapa ─────────────────────────────────────────────────────────────────
interface Info {
  t: string;
  filas: number;
  mb: number;
  apipos: boolean;
  apiposSp: string[];
  wss: boolean;
  panel: boolean;
  erp: { lee: boolean; escribe: boolean };
  erpSp: string[];
  escribenSp: string[];
}
const mapa: Info[] = tablas.map((r) => {
  const t = String(r.t);
  const re = new RegExp(`\\b${esc(t)}\\b`, 'i');
  const usanSp = (sps: Set<string>) => [...sps].filter((n) => re.test(defs.get(n)!)).sort();
  return {
    t,
    filas: Number(r.filas),
    mb: Number(r.mb),
    apipos: usoApipos(t),
    apiposSp: usanSp(spApipos),
    wss: new RegExp(`\\b${esc(t)}\\b`).test(codigoWss),
    panel: usoApipos(t, codigoPanel),
    erp: usoErp(t),
    erpSp: usanSp(spErp),
    escribenSp: [...defs]
      .filter(([, d]) => ESCRITURA(t).test(d))
      .map(([n]) => n)
      .sort(),
  };
});
const deApipos = mapa.filter((m) => m.apipos || m.apiposSp.length || m.wss);
const deErp = mapa.filter((m) => m.erp.lee || m.erp.escribe || m.erpSp.length);
const sinCubrir = deApipos.filter((m) => !(m.erp.lee || m.erp.escribe || m.erpSp.length));
const total = (xs: Info[]) => xs.reduce((s, m) => s + m.mb, 0).toFixed(1);

const md: string[] = [];
md.push(`# Mapa de tablas de la base legado (\`${BASE}\`)`, '');
md.push(
  `Generado el ${new Date().toISOString().slice(0, 10)} con \`sql/diagnostico/mapa-tablas.mts\` (solo lee \`information_schema\` y el código).`,
  'Las filas son aproximadas (`TABLE_ROWS` de InnoDB). "Vía SP": la tabla la usa un procedimiento que la aplicación llama (o uno llamado por él).',
  '',
);
md.push('## Resumen', '');
md.push(`| | Tablas | MB |`, `| --- | --- | --- |`);
md.push(`| Toda la base | ${mapa.length} | ${total(mapa)} |`);
md.push(
  `| Usadas por apipos (código, procedimientos o wss) | ${deApipos.length} | ${total(deApipos)} |`,
);
md.push(`| Usadas por erp-node | ${deErp.length} | ${total(deErp)} |`);
md.push(`| De apipos que erp-node **no** toca | ${sinCubrir.length} | ${total(sinCubrir)} |`);
md.push(`| Escritas por erp-node (directo) | ${mapa.filter((m) => m.erp.escribe).length} | |`);
const soloPanel = mapa.filter((m) => m.panel && !deApipos.includes(m));
md.push(
  `| Solo del panel web de apipos (apagado, no se porta) | ${soloPanel.length} | ${total(soloPanel)} |`,
  '',
);
md.push(
  `Procedimientos: ${rutinas.length} en la base (${sinDefinicion} sin definición visible para el usuario); apipos alcanza ${spApipos.size} y erp-node ${spErp.size}.`,
  '',
);
const spSoloApipos = [...spApipos].filter((n) => !spErp.has(n)).sort();
md.push(
  `Procedimientos que alcanza apipos y no erp-node: ${spSoloApipos.map((n) => `\`${n}\``).join(', ') || 'ninguno'}.`,
  '',
);
md.push('## Tablas de apipos que erp-node no toca', '');
md.push(
  sinCubrir.length
    ? sinCubrir
        .map(
          (m) =>
            `- \`${m.t}\` (${m.filas} filas)${m.apiposSp.length ? ` — vía ${m.apiposSp.join(', ')}` : ''}`,
        )
        .join('\n')
    : 'Ninguna: todo lo que usa apipos lo usa también erp-node (directo o por los mismos procedimientos).',
  '',
);
md.push('## Solo del panel web de apipos (apagado)', '');
md.push(
  'apipos trae un panel web (`routes/web.php`, `app/Http/Controllers/Panel`) que está apagado (`APP_PANEL_ENABLED`) y sin visitas en los registros de Apache. No es parte de la API del POS y no se porta.',
  '',
  soloPanel.map((m) => `\`${m.t}\``).join(', ') || 'Ninguna.',
  '',
);
md.push('## Las 25 tablas más grandes', '');
md.push('| Tabla | Filas | MB | apipos | erp-node |', '| --- | ---: | ---: | --- | --- |');
for (const m of [...mapa].sort((a, b) => b.mb - a.mb).slice(0, 25)) {
  md.push(
    `| \`${m.t}\` | ${m.filas} | ${m.mb} | ${m.apipos || m.apiposSp.length ? 'sí' : ''} | ${m.erp.lee || m.erp.escribe || m.erpSp.length ? 'sí' : ''} |`,
  );
}
md.push('', '## Tablas que usan apipos o erp-node', '');
md.push(
  '| Tabla | Filas | MB | apipos | erp-node | Procedimientos que la escriben |',
  '| --- | ---: | ---: | --- | --- | --- |',
);
const marca = (directo: boolean, sps: string[]) =>
  [directo ? 'directo' : '', sps.length ? `vía ${sps.length} SP` : ''].filter(Boolean).join(', ');
for (const m of mapa.filter((x) => deApipos.includes(x) || deErp.includes(x))) {
  const erp = [
    m.erp.escribe ? 'escribe' : m.erp.lee ? 'lee' : '',
    m.erpSp.length ? `vía ${m.erpSp.length} SP` : '',
  ]
    .filter(Boolean)
    .join(', ');
  const apipos = [marca(m.apipos, m.apiposSp), m.wss ? 'wss' : ''].filter(Boolean).join(', ');
  md.push(
    `| \`${m.t}\` | ${m.filas} | ${m.mb} | ${apipos} | ${erp} | ${m.escribenSp.slice(0, 4).join(', ')}${m.escribenSp.length > 4 ? ` (+${m.escribenSp.length - 4})` : ''} |`,
  );
}
mkdirSync(`${ERP}/docs/esquema-legado`, { recursive: true });
writeFileSync(`${ERP}/docs/esquema-legado/mapa-tablas.md`, `${md.join('\n')}\n`);

// Estructura completa (referencia para declarar tablas en libs/database).
const columnas = await consulta(
  `SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE tipo, IS_NULLABLE nulo, COLUMN_DEFAULT def, COLUMN_KEY k, EXTRA extra
     FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`,
  [BASE],
);
const indices = await consulta(
  `SELECT TABLE_NAME t, INDEX_NAME i, NON_UNIQUE nu, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) cols
     FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? GROUP BY TABLE_NAME, INDEX_NAME, NON_UNIQUE`,
  [BASE],
);
const llaves = await consulta(
  `SELECT TABLE_NAME t, CONSTRAINT_NAME n, COLUMN_NAME c, REFERENCED_TABLE_NAME rt, REFERENCED_COLUMN_NAME rc
     FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL`,
  [BASE],
);
mkdirSync(`${ERP}/.introspeccion-legado`, { recursive: true });
writeFileSync(
  `${ERP}/.introspeccion-legado/esquema.json`,
  JSON.stringify({ base: BASE, columnas, indices, llaves, mapa }, null, 1),
);
console.log(
  `${mapa.length} tablas; apipos ${deApipos.length}; erp-node ${deErp.length}; de apipos sin tocar en erp-node ${sinCubrir.length}; SP apipos ${spApipos.size}, erp-node ${spErp.size}; sin definición ${sinDefinicion}.`,
);
await db.end();
