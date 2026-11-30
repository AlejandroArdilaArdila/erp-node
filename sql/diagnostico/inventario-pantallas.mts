/**
 * Inventario de pantallas de Dolibarr para migrar el ERP a la aplicación nueva (apps/web):
 * catálogo completo (páginas PHP de cada módulo activo, estándar y propio, y menús de llx_menu)
 * cruzado con el uso real de los logs de acceso de Apache. SOLO LECTURA.
 *
 * 1) Conteo de uso por página, sin parámetros ni IPs (necesita sudo para leer los logs):
 *
 *   sudo sh -c 'zcat -f /var/log/httpd/mercaboy-erp_access.log*' \
 *     | awk '$9 ~ /^[23]/ {print $7}' | sed -E 's/[?].+$//; s#//+#/#g; s#([.]php)/.+$#\1#' \
 *     | grep -E '\.php$' | grep -v '^/apipos' | sort | uniq -c > /tmp/usos-dolibarr.txt
 *
 * 2) Inventario (Markdown por la salida estándar):
 *
 *   ENV_FILE=tenants/mercaboy.env USOS=/tmp/usos-dolibarr.txt \
 *     DOLIBARR_HTDOCS=/var/www/erp-mercaboy/erp/htdocs \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/inventario-pantallas.mts > docs/inventario-pantallas.md
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const fs = await import('node:fs');
const path = await import('node:path');

type Fila = Record<string, unknown>;
const env = process.env;
const htdocs = env.DOLIBARR_HTDOCS ?? '/var/www/erp-mercaboy/erp/htdocs';
const periodo = env.PERIODO ?? '';

/** Módulo estándar de Dolibarr (constante MAIN_MODULE_X) → carpetas con sus pantallas. */
const CARPETAS_ESTANDAR: Record<string, { nombre: string; carpetas: string[] }> = {
  SOCIETE: { nombre: 'Terceros y contactos', carpetas: ['societe', 'contact'] },
  FACTURE: { nombre: 'Facturas de venta', carpetas: ['compta/facture', 'compta/paiement'] },
  PROPALE: { nombre: 'Presupuestos', carpetas: ['comm/propal'] },
  COMMANDE: { nombre: 'Pedidos de venta', carpetas: ['commande'] },
  FOURNISSEUR: { nombre: 'Proveedores (pedidos y facturas)', carpetas: ['fourn'] },
  PRODUCT: { nombre: 'Productos y servicios', carpetas: ['product'] },
  STOCK: { nombre: 'Stock y almacenes', carpetas: ['product/stock', 'product/inventory'] },
  VARIANTS: { nombre: 'Variantes de producto', carpetas: ['variants'] },
  CATEGORIE: { nombre: 'Categorías', carpetas: ['categories'] },
  BANQUE: { nombre: 'Bancos y cajas', carpetas: ['compta/bank'] },
  SALARIES: { nombre: 'Salarios', carpetas: ['salaries'] },
  AGENDA: { nombre: 'Agenda', carpetas: ['comm/action'] },
  BOM: { nombre: 'Listas de materiales', carpetas: ['bom'] },
  MRP: { nombre: 'Fabricación (MRP)', carpetas: ['mrp'] },
  EXPORT: { nombre: 'Exportaciones', carpetas: ['exports'] },
  IMPORT: { nombre: 'Importaciones', carpetas: ['imports'] },
  USER: { nombre: 'Usuarios y grupos', carpetas: ['user'] },
};
/** Siempre presentes (no son módulos activables). */
const GENERALES = { nombre: 'Inicio y administración', carpetas: ['', 'admin'] };
/** Carpetas que no son pantallas. */
const NO_PANTALLA =
  /(^|\/)(class|lib|core|tpl|ajax|langs|sql|vendor|js|css|img|images|theme|test|tests|scripts|backport|build|node_modules|includes|views|templates|cron|triggers|boxes|doc|docs|fonts)(\/|$)/;

const usos = new Map<string, number>();
if (env.USOS && fs.existsSync(env.USOS)) {
  for (const linea of fs.readFileSync(env.USOS, 'utf8').split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)$/.exec(linea);
    if (m) usos.set(m[2]!.replace(/^\/+/, ''), Number(m[1]));
  }
}

/** Páginas .php de una carpeta (sin recorrer subcarpetas para la raíz de htdocs). */
function paginas(carpeta: string, recursivo: boolean): string[] {
  const base = path.join(htdocs, carpeta);
  if (!fs.existsSync(base)) return [];
  const out: string[] = [];
  const recorrer = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, e.name);
      const rel = path.relative(htdocs, completo);
      if (e.isDirectory()) {
        if (recursivo && !NO_PANTALLA.test(rel + '/')) recorrer(completo);
      } else if (e.name.endsWith('.php') && !/ajax/i.test(e.name) && !NO_PANTALLA.test(rel)) {
        out.push(rel);
      }
    }
  };
  recorrer(base);
  return out.sort();
}

const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  connectionLimit: 1,
});
const q = async (sql: string) => ((await pool.query(sql)) as unknown as [Fila[]])[0];
const activos = new Set(
  (
    await q(
      "SELECT REPLACE(name, 'MAIN_MODULE_', '') AS m FROM llx_const WHERE name REGEXP '^MAIN_MODULE_[A-Z0-9]+$' AND value = '1'",
    )
  ).map((f) => String(f.m)),
);
const menus = await q(
  `SELECT module, type, titre, url, perms, enabled FROM llx_menu
    WHERE IFNULL(module, '') <> '' ORDER BY module, fk_mainmenu, position`,
);
await pool.end();

interface Modulo {
  clave: string;
  nombre: string;
  tipo: 'estándar' | 'propio' | 'general';
  paginas: string[];
}
const modulos: Modulo[] = [];
modulos.push({
  clave: 'GENERAL',
  nombre: GENERALES.nombre,
  tipo: 'general',
  paginas: [...paginas('', false), ...paginas('admin', true)],
});
for (const [clave, def] of Object.entries(CARPETAS_ESTANDAR)) {
  if (!activos.has(clave)) continue;
  const ps = def.carpetas.flatMap((c) => paginas(c, true));
  modulos.push({ clave, nombre: def.nombre, tipo: 'estándar', paginas: [...new Set(ps)] });
}
// STOCK está dentro de product/: que PRODUCT no cuente sus páginas.
const deStock = new Set(modulos.find((m) => m.clave === 'STOCK')?.paginas ?? []);
for (const m of modulos)
  if (m.clave === 'PRODUCT') m.paginas = m.paginas.filter((p) => !deStock.has(p));
for (const dir of fs.existsSync(path.join(htdocs, 'custom'))
  ? fs.readdirSync(path.join(htdocs, 'custom')).sort()
  : []) {
  if (!activos.has(dir.toUpperCase())) continue;
  modulos.push({
    clave: dir.toUpperCase(),
    nombre: dir,
    tipo: 'propio',
    paginas: paginas(`custom/${dir}`, true),
  });
}

const usoDe = (p: string) => usos.get(p) ?? 0;
const conocidas = new Set(modulos.flatMap((m) => m.paginas));
const lineas: string[] = [];
const out = (s = '') => lineas.push(s);

out('# Inventario de pantallas de Dolibarr');
out();
out(
  'Generado con `sql/diagnostico/inventario-pantallas.mts` (catálogo de páginas PHP de cada módulo activo y menús de `llx_menu`, cruzado con los logs de acceso de Apache). Es la base del backlog de la migración del frontend (`apps/web`, Angular).',
);
out();
out(
  `- Módulos activos: ${activos.size}. Páginas catalogadas: ${conocidas.size}. Solicitudes a páginas en los logs: ${[...usos.values()].reduce((a, b) => a + b, 0)}.`,
);
if (periodo) out(`- Logs: ${periodo}.`);
out(
  '- "Página" = archivo .php que se abre en el navegador (sin clases, librerías, plantillas ni AJAX). Una pantalla de la aplicación nueva puede reunir varias páginas (ficha, lista, pestañas).',
);
out();
out('## Resumen por módulo');
out();
out('| Módulo | Tipo | Páginas | Con uso | Solicitudes | Más usada |');
out('| --- | --- | ---: | ---: | ---: | --- |');
const resumen = modulos
  .map((m) => {
    const usadas = m.paginas.filter((p) => usoDe(p) > 0).sort((a, b) => usoDe(b) - usoDe(a));
    return { m, usadas, total: usadas.reduce((a, p) => a + usoDe(p), 0) };
  })
  .sort((a, b) => b.total - a.total || b.m.paginas.length - a.m.paginas.length);
for (const { m, usadas, total } of resumen) {
  out(
    `| ${m.nombre} (\`${m.clave}\`) | ${m.tipo} | ${m.paginas.length} | ${usadas.length} | ${total} | ${usadas[0] ? `\`${usadas[0]}\` (${usoDe(usadas[0])})` : '—'} |`,
  );
}
out();
out('## Páginas usadas, por módulo');
for (const { m, usadas } of resumen) {
  if (usadas.length === 0) continue;
  out();
  out(`### ${m.nombre} (\`${m.clave}\`)`);
  out();
  out('| Página | Solicitudes |');
  out('| --- | ---: |');
  for (const p of usadas) out(`| \`${p}\` | ${usoDe(p)} |`);
  out();
  out(`Sin uso en los logs: ${m.paginas.length - usadas.length} páginas.`);
}
const fuera = [...usos.entries()].filter(([p]) => !conocidas.has(p)).sort((a, b) => b[1] - a[1]);
out();
out('## Páginas con uso fuera de los módulos catalogados');
out();
out('Infraestructura (imágenes, temas, AJAX) y páginas de módulos no activos o de otras carpetas.');
out();
out('| Página | Solicitudes |');
out('| --- | ---: |');
for (const [p, n] of fuera.slice(0, 40)) out(`| \`${p}\` | ${n} |`);
if (fuera.length > 40) out(`| … ${fuera.length - 40} más | |`);
out();
out('## Menús de los módulos propios (`llx_menu`)');
out();
out('| Módulo | Tipo | Título | URL | Solicitudes |');
out('| --- | --- | --- | --- | ---: |');
for (const f of menus) {
  const url = String(f.url ?? '')
    .replace(/\?.*/, '')
    .replace(/^\/+/, '');
  const u = url.startsWith('custom/') ? url : `custom/${url}`;
  out(
    `| ${String(f.module)} | ${String(f.type)} | ${String(f.titre ?? '')} | \`${String(f.url ?? '').replace(/\|/g, '\\|')}\` | ${usoDe(url) || usoDe(u)} |`,
  );
}
out();
out('## Catálogo completo de páginas sin uso, por módulo');
for (const { m, usadas } of resumen) {
  const sin = m.paginas.filter((p) => !usadas.includes(p));
  if (sin.length === 0) continue;
  out();
  out(`<details><summary>${m.nombre} (\`${m.clave}\`): ${sin.length} páginas</summary>`);
  out();
  for (const p of sin) out(`- \`${p}\``);
  out();
  out('</details>');
}
process.stdout.write(lineas.join('\n') + '\n');
