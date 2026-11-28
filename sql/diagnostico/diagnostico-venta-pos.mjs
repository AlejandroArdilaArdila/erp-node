// Diagnóstico de SOLO LECTURA de la venta POS (ver docs/analisis-venta-pos.md).
//
//   node sql/diagnostico/diagnostico-venta-pos.mjs /ruta/al/.env/de/apipos
//
// - Lee DB_HOST/DB_PORT/DB_DATABASE/DB_USERNAME/DB_PASSWORD del .env indicado (formato de
//   Laravel). Con DB_HOST=localhost usa el socket /var/lib/mysql/mysql.sock (o MYSQL_SOCKET).
// - Todo corre en START TRANSACTION READ ONLY y con max_execution_time de 20 s.
// - Solo imprime conteos, tiempos y planes de ejecución: nunca credenciales ni datos de clientes.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// mysql2 se toma de las dependencias de erp-node.
const require = createRequire(new URL('../../package.json', import.meta.url));
const mysql = require('mysql2/promise');

const env = Object.fromEntries(
  readFileSync(
    process.argv[2] ??
      (() => {
        throw new Error('Uso: node diagnostico-venta-pos.mjs /ruta/.env');
      })(),
    'utf8',
  )
    .split('\n')
    .filter((l) => /^DB_(HOST|PORT|DATABASE|USERNAME|PASSWORD|SOCKET)=/.test(l))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, '')];
    }),
);
const c = await mysql.createConnection({
  ...(env.DB_HOST === 'localhost'
    ? { socketPath: process.env.MYSQL_SOCKET ?? '/var/lib/mysql/mysql.sock' }
    : { host: env.DB_HOST, port: Number(env.DB_PORT || 3306) }),
  user: env.DB_USERNAME,
  password: env.DB_PASSWORD,
  database: env.DB_DATABASE,
  dateStrings: true,
});
const q = async (sql, p = []) => (await c.query(sql, p))[0];
const t = async (etiqueta, sql, p = []) => {
  const i = performance.now();
  const r = await q(sql, p);
  console.log(`${etiqueta}: ${(performance.now() - i).toFixed(0)} ms`);
  return r;
};

await q('SET SESSION max_execution_time = 20000');
await q('START TRANSACTION READ ONLY');
try {
  console.log('== Servidor');
  console.log(
    await q(
      `SELECT @@version v, @@transaction_isolation iso, @@innodb_lock_wait_timeout lock_wait, @@innodb_buffer_pool_size/1024/1024 buffer_mb, @@slow_query_log slow, @@long_query_time lqt, @@innodb_print_all_deadlocks deadlocks`,
    ),
  );
  console.log(
    await q(
      `SELECT table_name t, table_rows filas_aprox, ROUND((data_length+index_length)/1024/1024) mb FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN ('llx_facture','llx_facturedet','llx_facture_extrafields','llx_product_stock','llx_stock_mouvement','llx_integros_accounting_bookkeeping') ORDER BY 1`,
    ),
  );

  console.log('\n== H2: duplicados por ref_local');
  console.log(
    await q(`SHOW INDEX FROM llx_facture_extrafields WHERE Column_name = 'ref_local'`).then((r) =>
      r.map((x) => ({ index: x.Key_name, unico: x.Non_unique === 0 })),
    ),
  );
  console.log(
    await t(
      'consulta duplicados',
      `SELECT COUNT(*) grupos, IFNULL(SUM(n - 1), 0) facturas_de_mas, MIN(primera) desde, MAX(primera) hasta FROM (SELECT ref_local, COUNT(*) n, MIN(f.datec) primera FROM llx_facture_extrafields fe JOIN llx_facture f ON f.rowid = fe.fk_object WHERE fe.ref_local IS NOT NULL AND fe.ref_local <> '' AND f.ref NOT LIKE '(PROV%' GROUP BY ref_local HAVING COUNT(*) > 1) d`,
    ),
  );

  console.log('\n== H1: numeración (todas las resoluciones activas)');
  const tablasResolucion = [
    'llx_facturacione_config_invoice',
    'llx_facturacione_config_invoice_pos',
    'llx_facturacione_config_invoice_borrador',
    'llx_facturacione_config_creditnote',
    'llx_facturacione_config_creditnote_pos',
    'llx_facturacione_config_creditnote_borrador',
  ];
  const existentes = new Set(
    (
      await q(
        `SELECT table_name t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name IN (?)`,
        [tablasResolucion],
      )
    ).map((r) => r.t),
  );
  const prefijos = [];
  for (const tabla of tablasResolucion) {
    if (!existentes.has(tabla)) {
      console.log(`  ${tabla}: no existe`);
      continue;
    }
    const filas = await q(`SELECT prefijo, de, a FROM ${tabla} WHERE estado = 1`);
    console.log(`  ${tabla}: ${filas.length} activa(s)`);
    for (const f of filas) prefijos.push({ ...f, tabla });
  }
  console.log('  prefijos usados en los últimos 30 días (facturas no PROV):');
  console.log(
    await q(
      `SELECT LEFT(ref, LENGTH(ref) - LENGTH(REGEXP_SUBSTR(ref, '[0-9]+$'))) prefijo, COUNT(*) facturas FROM llx_facture WHERE datec >= NOW() - INTERVAL 30 DAY AND ref NOT LIKE '(PROV%' GROUP BY prefijo ORDER BY facturas DESC LIMIT 10`,
    ),
  );
  for (const { prefijo, de, a, tabla } of prefijos) {
    if (!prefijo) continue;
    const n = prefijo.length;
    const filtro = `ref LIKE CONCAT(?, '%') AND ref NOT LIKE '%PROV%' AND SUBSTRING(ref, ? + 1, 1) REGEXP '^[0-9]$'`;
    const [ult] = await t(
      `  [${prefijo}] (${tabla.replace('llx_facturacione_config_', '')}) último número (lo que hace cada venta)`,
      `SELECT CAST(SUBSTRING(ref, ? + 1) AS UNSIGNED) u FROM llx_facture WHERE ${filtro} ORDER BY CAST(SUBSTRING(ref, ? + 1) AS UNSIGNED) DESC LIMIT 1`,
      [n, prefijo, n, n],
    );
    const ultimo = Math.max(Number(ult?.u ?? 0), de - 1);
    const [cnt] = await t(
      `  [${prefijo}] COUNT(*) del rango`,
      `SELECT COUNT(*) c FROM llx_facture WHERE ${filtro} AND CAST(SUBSTRING(ref, ? + 1) AS UNSIGNED) BETWEEN ? AND ?`,
      [prefijo, n, n, de, ultimo],
    );
    const huecos = ultimo - de + 1 - Number(cnt.c);
    console.log(
      `  [${prefijo}] rango ${de}-${a}, último ${ultimo}, facturas ${cnt.c}, huecos ${huecos} → ${huecos > 0 ? 'cada venta ejecuta también la búsqueda de huecos (NOT IN)' : 'sin huecos'}`,
    );
    const plan = await q(
      `EXPLAIN FORMAT=TRADITIONAL SELECT CAST(SUBSTRING(ref, ? + 1) AS UNSIGNED) u FROM llx_facture WHERE ${filtro} ORDER BY CAST(SUBSTRING(ref, ? + 1) AS UNSIGNED) DESC LIMIT 1`,
      [n, prefijo, n, n],
    );
    console.log(
      '  plan:',
      plan.map((p) => ({ type: p.type, key: p.key, rows: p.rows, Extra: p.Extra })),
    );
  }

  console.log('\n== Concurrencia real (últimos 30 días)');
  console.log(
    await q(
      `SELECT COUNT(*) facturas_30_dias, MIN(datec) primera, MAX(datec) ultima FROM llx_facture WHERE datec >= NOW() - INTERVAL 30 DAY AND ref NOT LIKE '(PROV%'`,
    ),
  );
  console.log(
    await q(
      `SELECT MAX(n) max_por_minuto, ROUND(AVG(n),1) promedio_minutos_con_venta FROM (SELECT DATE_FORMAT(datec, '%Y-%m-%d %H:%i') m, COUNT(*) n FROM llx_facture WHERE datec >= NOW() - INTERVAL 30 DAY AND ref NOT LIKE '(PROV%' GROUP BY m) x`,
    ),
  );
  console.log(
    await q(
      `SELECT HOUR(datec) hora, COUNT(*) ventas FROM llx_facture WHERE datec >= NOW() - INTERVAL 30 DAY AND ref NOT LIKE '(PROV%' GROUP BY hora ORDER BY ventas DESC LIMIT 3`,
    ),
  );
} finally {
  await q('ROLLBACK');
  await c.end();
}
