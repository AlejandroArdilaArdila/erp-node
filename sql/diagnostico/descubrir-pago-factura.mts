/**
 * Descubre los efectos de registrar el pago de una factura con la pantalla de integros: en una COPIA
 * de mercaboy deja una factura pagada como pendiente (sin su pago), toma la huella de todas las
 * tablas (CHECKSUM TABLE), corre el pago PHP (php/pago-factura-copia.php) y muestra qué tablas
 * cambiaron y sus filas nuevas o modificadas. Es la etapa 1 del port de pagos (base del comparador).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/descubrir-pago-factura.mts [idFactura] [idCuenta]
 *
 * Deja la copia mercaboy_prueba_pagos_php para revisarla. Nunca toca la base real.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');

const env = process.env;
const COPIA = 'mercaboy_prueba_pagos_php';
const idFactura = Number(process.argv[2] ?? 3642);
const idCuenta = Number(process.argv[3] ?? 12);
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string) => execFileSync('mysql', [...mysqlArgs, '-e', sql], { env: mysqlEnv });

// Documentos de prueba (nunca los reales): el PDF que regenera Dolibarr va aquí. Con el logo de la
// empresa para que el PDF se arme igual.
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-pagos');
rmSync(DOCUMENTOS, { recursive: true, force: true });
execFileSync('mkdir', [
  '-p',
  join(DOCUMENTOS, 'mycompany'),
  join(DOCUMENTOS, 'facture'),
  join(DOCUMENTOS, 'admin', 'temp'),
]);
execFileSync('sh', [
  '-c',
  `sudo -n cp -r /var/www/erp-mercaboy/erp/documents/mycompany/. ${DOCUMENTOS}/mycompany/ && sudo -n chown -R $(id -u):$(id -g) ${DOCUMENTOS}`,
]);
const volcado = join(tmpdir(), `pagos-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
mysql(
  `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);

const db = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
});
const filas = async <T,>(sql: string, p: unknown[] = []) => (await db.query(sql, p))[0] as T[];

// Escenario: la factura vuelve a quedar validada y sin pagar (se quita su pago de la copia).
const [f] = await filas<{ fk_soc: number; total_ttc: string; ref: string }>(
  'SELECT fk_soc, total_ttc, ref FROM llx_facture WHERE rowid = ?',
  [idFactura],
);
if (!f) throw new Error(`No existe la factura ${idFactura}`);
await db.query('DELETE FROM llx_paiement_facture WHERE fk_facture = ?', [idFactura]);
// El motor contable de integros solo corre si el NIT de la empresa es el de la licencia (CODLICENCE de
// custom/integros/core/modules/conf/autorization.php). En mercaboy no lo es (999999999): en la COPIA se
// pone el de la licencia para tener la referencia completa, con asientos.
const licencia = /define\("CODLICENCE",\s*(\d+)\)/.exec(
  execFileSync('sudo', [
    '-n',
    'cat',
    '/var/www/erp-mercaboy/erp/htdocs/custom/integros/core/modules/conf/autorization.php',
  ]).toString(),
)?.[1];
if (!licencia) throw new Error('No se encontró CODLICENCE');
await db.query("UPDATE llx_const SET value = ? WHERE name = 'MAIN_INFO_SIREN'", [licencia]);
// Venta a crédito: el asiento de la factura deja la cuenta por cobrar abierta. Las ventas del POS
// son de contado (su asiento la cancela contra caja): en la COPIA se quita esa cancelación. Así el
// recibo de caja la toma del asiento (getCuentasFacturaAsiento). La consulta de respaldo por
// plantilla contable falla en este servidor con ONLY_FULL_GROUP_BY (error de integros).
await db.query(
  `DELETE b FROM llx_integros_accounting_bookkeeping b
    WHERE b.fk_doc = ? AND b.doc_type = 'customer_invoice'
      AND ((b.numero_compte LIKE '13%' AND b.credit > 0) OR (b.numero_compte LIKE '11%' AND b.debit > 0))`,
  [idFactura],
);
await db.query(
  'UPDATE llx_facture SET paye = 0, fk_statut = 1, close_code = NULL WHERE rowid = ?',
  [idFactura],
);

const tablas = (
  await filas<{ t: string }>(
    "SELECT table_name t FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE'",
    [COPIA],
  )
).map((x) => x.t);
const huella = async () => {
  const m = new Map<string, string>();
  for (let i = 0; i < tablas.length; i += 50) {
    const r = await filas<{ Table: string; Checksum: string | null }>(
      `CHECKSUM TABLE ${tablas
        .slice(i, i + 50)
        .map((x) => `\`${x}\``)
        .join(', ')}`,
    );
    for (const x of r) m.set(x.Table.split('.').pop() ?? x.Table, String(x.Checksum));
  }
  return m;
};
const maximos = async () => {
  const m = new Map<string, number>();
  const conRowid = await filas<{ t: string; c: string }>(
    `SELECT table_name t, column_name c FROM information_schema.columns
      WHERE table_schema = ? AND column_key = 'PRI' AND extra LIKE '%auto_increment%'`,
    [COPIA],
  );
  for (const x of conRowid) {
    const [r] = await filas<{ m: number | null }>(`SELECT MAX(\`${x.c}\`) m FROM \`${x.t}\``);
    m.set(x.t, Number(r?.m ?? 0));
  }
  return { m, columna: new Map(conRowid.map((x) => [x.t, x.c])) };
};

const antes = await huella();
const maxAntes = await maximos();
const entrada = {
  usuario: 1,
  tercero: f.fk_soc,
  facturas: { [idFactura]: f.total_ttc },
  cuenta: idCuenta,
  modo: 'LIQ',
  fecha: '2026-12-01',
  numero: '',
  nota: `Pago de prueba de ${f.ref}`,
  cerrar: true,
};
const { spawnSync } = await import('node:child_process');
const php = spawnSync('php83', ['sql/diagnostico/php/pago-factura-copia.php'], {
  env: { ...env, COPIA, DOCUMENTOS, ENTRADA: JSON.stringify(entrada) },
});
const avisos = php.stderr
  .toString()
  .split('\n')
  .filter((l) => l.trim() && !l.includes('imagepng') && !l.includes('imagecreatefrompng'));
console.log('PHP (salida):', php.stdout.toString().trim());
if (avisos.length) console.log('PHP (errores):', avisos.slice(0, 15).join('\n'));
const despues = await huella();
const cambiadas = tablas.filter((t) => antes.get(t) !== despues.get(t));
console.log(`\nTablas que cambiaron (${cambiadas.length}):`, cambiadas.join(', '));
for (const t of cambiadas) {
  const col = maxAntes.columna.get(t);
  const nuevas = col
    ? await filas<Record<string, unknown>>(
        `SELECT * FROM \`${t}\` WHERE \`${col}\` > ? ORDER BY \`${col}\``,
        [maxAntes.m.get(t) ?? 0],
      )
    : [];
  console.log(`\n── ${t}: ${nuevas.length} fila(s) nueva(s)`);
  for (const r of nuevas.slice(0, 20)) console.log(JSON.stringify(r));
}
const [fa] = await filas('SELECT paye, fk_statut, close_code FROM llx_facture WHERE rowid = ?', [
  idFactura,
]);
console.log('\nFactura después:', fa);
await db.end();
