/**
 * Comparador de la consulta de bancos y cajas: Dolibarr (Account::solde y la ficha, en
 * php/bancos-copia.php) contra erp-node (BancosWebService) sobre una COPIA de mercaboy con
 * movimientos sembrados (mercaboy casi no tiene): saldo, tipo, estado, cuenta contable y uso de cada
 * cuenta; y que el saldo acumulado del movimiento más reciente sea el saldo de la cuenta.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bancos-web.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { BancosWebRepositorio } =
  await import('../../libs/domain/src/bancos/bancos-web.repositorio.js');
const { BancosWebService } = await import('../../libs/domain/src/bancos/bancos-web.service.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_bancos';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-bancos');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `bancos-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    '-e',
    `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  ],
  { env: mysqlEnv },
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);

const db = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
// Movimientos sembrados: varias fechas (no en orden de id), entradas y salidas, una cuenta cerrada.
const mov = (cuenta: number, fecha: string, monto: number, label: string, tipo = 'LIQ') =>
  db.query(
    `INSERT INTO llx_bank (datec, datev, dateo, amount, label, fk_account, fk_user_author, fk_type, rappro)
     VALUES (NOW(), ?, ?, ?, ?, ?, 1, ?, 0)`,
    [fecha, fecha, monto, label, cuenta, tipo],
  );
await mov(12, '2026-11-20', 150000, '(CustomerInvoicePayment)');
await mov(12, '2026-11-25', -40000.5, '(SupplierInvoicePayment)', 'VIR');
await mov(12, '2026-11-22', 10450.25, 'Consignación manual');
await mov(2, '2026-11-28', 99999.99, '(CustomerInvoicePayment)', 'DAV');
await mov(2, '2026-11-01', -500, 'Comisión');
await db.query('UPDATE llx_bank_account SET clos = 1 WHERE rowid = 5');

const r = spawnSync('php83', ['sql/diagnostico/php/bancos-copia.php'], {
  env: { ...env, COPIA, DOCUMENTOS },
});
if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
const php = JSON.parse(r.stdout.toString()) as Array<{
  id: number;
  ref: string;
  etiqueta: string;
  tipo: number;
  saldo: string;
  cerrada: boolean;
  cuentaContable: string;
  conciliable: boolean;
  uso: number;
}>;

const servicio = new BancosWebService(
  new BancosWebRepositorio(drizzle({ client: db, schema: esquema, mode: 'default' }) as never),
  {} as never,
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp = await servicio.consultar(1, { cantidad: 500 });
let diferencias = 0;
for (const p of php) {
  const e = erp.filas.find((f) => f.id === p.id);
  const a = [
    p.ref,
    p.etiqueta,
    p.tipo,
    Number(p.saldo).toFixed(2),
    p.cerrada ? 'cerrada' : 'abierta',
    p.cuentaContable || null,
    p.conciliable,
    p.uso || 2,
  ];
  const b = e
    ? [
        e.ref,
        e.etiqueta,
        e.tipo,
        Number(e.saldo).toFixed(2),
        e.estado,
        e.cuentaContable,
        e.conciliable,
        e.uso,
      ]
    : null;
  const igual = JSON.stringify(a) === JSON.stringify(b);
  if (!igual) diferencias++;
  const movs = await servicio.movimientos(actor, p.id, { cantidad: '1' });
  const ultimo = movs.movimientos[0]?.saldo ?? '0.00';
  const cuadra = Number(ultimo).toFixed(2) === Number(p.saldo).toFixed(2) || movs.total === 0;
  if (!cuadra) diferencias++;
  console.log(
    `${igual ? 'igual     ' : 'DIFERENCIA'} ${p.ref}: saldo ${p.saldo}${igual ? '' : `\n    PHP ${JSON.stringify(a)}\n    ERP ${JSON.stringify(b)}`} · ${movs.total} movimientos, último saldo ${ultimo} ${cuadra ? '✓' : '✗'}`,
  );
}
await servicio.ficha(actor, 12);
const m12 = await servicio.movimientos(actor, 12, {});
console.log('\nMovimientos de CREDIBANCO:');
for (const m of m12.movimientos)
  console.log(`  ${m.fechaValor} ${m.descripcion} ${m.monto} → saldo ${m.saldo}`);
await db.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
