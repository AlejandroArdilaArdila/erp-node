/**
 * Comparador del pago de facturas de cliente: integros (PHP, php/pago-factura-copia.php) contra
 * erp-node (PagosFacturasService) sobre dos COPIAS idénticas de mercaboy, con los mismos escenarios
 * en el mismo orden. Compara fila por fila lo que cada uno deja en las tablas del pago, sin las
 * columnas de reloj. Diferencias aceptadas (docs/pagos-facturas.md): el PDF de la factura (ecm_files)
 * no se regenera en erp-node. Los escenarios con descuento usan el descuento financiero de erp-node
 * armado con las piezas reales de integros (ver el banco PHP), con la cuenta del descuento
 * configurada solo en las copias.
 *
 * Preparación igual en ambas copias: NIT de la licencia contable (el motor de integros solo corre
 * con él) y facturas de venta del POS vueltas a pendientes y "a crédito" (sin su pago ni la
 * cancelación de contado de su asiento).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-pago-factura.mts
 *
 * Deja las copias mercaboy_prueba_pagos_php y mercaboy_prueba_pagos_erp para revisarlas.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { PagosFacturasRepositorio } =
  await import('../../libs/domain/src/facturacion/pagos-facturas.repositorio.js');
const { PagosFacturasService } =
  await import('../../libs/domain/src/facturacion/pagos-facturas.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const PHP = 'mercaboy_prueba_pagos_php';
const ERP = 'mercaboy_prueba_pagos_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-pagos');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string) => execFileSync('mysql', [...mysqlArgs, '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copias y documentos de prueba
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
const volcado = join(tmpdir(), `pagos-cmp-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const c of [PHP, ERP]) {
  mysql(
    `DROP DATABASE IF EXISTS ${c}; CREATE DATABASE ${c} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${c} < ${volcado}`], { env: mysqlEnv });
}
rmSync(volcado);

const conexion = (base: string) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database: base,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
const php = conexion(PHP);
const erp = conexion(ERP);
const licencia = /define\("CODLICENCE",\s*(\d+)\)/.exec(
  execFileSync('sudo', [
    '-n',
    'cat',
    '/var/www/erp-mercaboy/erp/htdocs/custom/integros/core/modules/conf/autorization.php',
  ]).toString(),
)?.[1];
if (!licencia) throw new Error('No se encontró CODLICENCE');

// Facturas con asiento (las únicas que integros puede pagar): pendientes y a crédito.
const [conAsiento] = (await php.query(
  `SELECT DISTINCT b.fk_doc AS id FROM llx_integros_accounting_bookkeeping b
     JOIN llx_facture f ON f.rowid = b.fk_doc WHERE b.doc_type = 'customer_invoice' ORDER BY b.fk_doc`,
)) as unknown as [Array<{ id: number }>];
const idsFacturas = conAsiento.map((x) => Number(x.id));
for (const db of [php, erp]) {
  await db.query("UPDATE llx_const SET value = ? WHERE name = 'MAIN_INFO_SIREN'", [licencia]);
  await db.query("DELETE FROM llx_const WHERE name = 'INTEGROS_CUENTA_DESCUENTO_PAGO_CLIENTE'");
  await db.query(
    "INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('INTEGROS_CUENTA_DESCUENTO_PAGO_CLIENTE', 1, '53053501', 'chaine', 0)",
  );
  await db.query('DELETE FROM llx_paiement_facture WHERE fk_facture IN (?)', [idsFacturas]);
  await db.query(
    'UPDATE llx_facture SET paye = 0, fk_statut = 1, close_code = NULL WHERE rowid IN (?)',
    [idsFacturas],
  );
  await db.query(
    `DELETE b FROM llx_integros_accounting_bookkeeping b
      WHERE b.fk_doc IN (?) AND b.doc_type = 'customer_invoice'
        AND ((b.numero_compte LIKE '13%' AND b.credit > 0) OR (b.numero_compte LIKE '11%' AND b.debit > 0))`,
    [idsFacturas],
  );
}
const totales = new Map<number, string>();
const [tot] = (await php.query('SELECT rowid, total_ttc FROM llx_facture WHERE rowid IN (?)', [
  idsFacturas,
])) as unknown as [Array<{ rowid: number; total_ttc: string }>];
for (const r of tot) totales.set(Number(r.rowid), String(r.total_ttc));
const [usuario] = (await php.query(
  'SELECT rowid, login FROM llx_user WHERE rowid = 1',
)) as unknown as [Array<{ rowid: number; login: string }>];
const actor = { id: 1, login: String(usuario[0]?.login), nombre: 'Admin', admin: true, entity: 1 };

// ---------------------------------------------------------------- escenarios (mismo orden en ambas)
const [f1, f2, f3] = idsFacturas;
const mitad = (id: number) => Math.round(Number(totales.get(id)) / 2).toString();
const escenarios = [
  {
    nombre: 'una factura, pago total',
    facturas: [{ id: f1!, valor: totales.get(f1!)! }],
    cuenta: 12,
    modo: 'LIQ',
    nota: 'Pago total',
  },
  {
    nombre: 'pago parcial',
    facturas: [{ id: f2!, valor: mitad(f2!) }],
    cuenta: 12,
    modo: 'VIR',
    nota: 'Abono parcial',
    numero: 'TRX-55',
  },
  {
    nombre: 'resto del parcial con descuento',
    facturas: [
      {
        id: f2!,
        valor: (Number(totales.get(f2!)) - Number(mitad(f2!)) - 1500).toString(),
        descuento: '1500',
      },
    ],
    cuenta: 2,
    modo: 'DAV',
    nota: '',
  },
  {
    nombre: 'dos facturas en un pago, una con descuento',
    facturas: [
      { id: f3!, valor: totales.get(f3!)! },
      ...(idsFacturas[3]
        ? [
            {
              id: idsFacturas[3],
              valor: (Number(totales.get(idsFacturas[3])) - 2350.5).toFixed(2),
              descuento: '2350.50',
            },
          ]
        : []),
    ],
    cuenta: 12,
    modo: 'LIQ',
    nota: 'Pago de varias facturas',
    conceptoDescuento: 'Pronto pago 2%',
  },
] as Array<{
  nombre: string;
  facturas: Array<{ id: number; valor: string; descuento?: string }>;
  cuenta: number;
  modo: string;
  nota: string;
  numero?: string;
  conceptoDescuento?: string;
}>;

const TABLAS = [
  'paiement',
  'paiement_facture',
  'bank',
  'bank_url',
  'actioncomm',
  'actioncomm_resources',
  'integros_recibo_caja',
  'integros_recibo_caja_detail',
  'integros_recibo_caja_metodos_pago',
  'integros_recibo_caja_movimientos',
  'integros_paiement_rel',
  'integros_accounting_bookkeeping',
  'integros_auditoria_cambios',
];
const RELOJ = new Set([
  'tms',
  'datec',
  'date_creation',
  'date_modif',
  'date_lim_reglement',
  'date_closing',
  'datep',
  'datep2',
  'date_c',
]);
const maximos = async (db: typeof php) => {
  const m = new Map<string, number>();
  for (const t of TABLAS) {
    const col = t === 'actioncomm' ? 'id' : 'rowid';
    const [r] = (await db.query(`SELECT MAX(${col}) m FROM llx_${t}`)) as unknown as [
      Array<{ m: number | null }>,
    ];
    m.set(t, Number(r[0]?.m ?? 0));
  }
  return m;
};
const nuevas = async (db: typeof php, desde: Map<string, number>, t: string) => {
  const col = t === 'actioncomm' ? 'id' : 'rowid';
  const [r] = (await db.query(`SELECT * FROM llx_${t} WHERE ${col} > ? ORDER BY ${col}`, [
    desde.get(t) ?? 0,
  ])) as unknown as [Array<Record<string, unknown>>];
  return r.map((x) => {
    const y: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x))
      if (!RELOJ.has(k)) y[k] = k === 'cambios' ? JSON.parse(String(v)) : v;
    return y;
  });
};

// erp-node con un usuario MySQL que solo tiene SELECT, los permisos de erp_node de hoy y los del
// script de pagos: así también se prueban los GRANT.
const { readFileSync } = await import('node:fs');
const { randomBytes } = await import('node:crypto');
const USUARIO = 'erp_pagos_prueba';
const CLAVE = `Pg-${randomBytes(12).toString('base64url')}#9x`;
const actuales = execFileSync(
  'mysql',
  [...mysqlArgs, '-N', '-e', "SHOW GRANTS FOR 'erp_node'@'127.0.0.1'"],
  { env: mysqlEnv },
)
  .toString()
  .split('\n')
  .filter((l) => l.includes('`mercaboy`.`'))
  .map((l) => l.trim());
const nuevosGrant = readFileSync('sql/2026-12-01_pagos-facturas-web.sql', 'utf8')
  .split('\n')
  .filter((l) => l.startsWith('GRANT'));
mysql(
  `DROP USER IF EXISTS '${USUARIO}'@'localhost'; CREATE USER '${USUARIO}'@'localhost' IDENTIFIED BY '${CLAVE}';
   GRANT SELECT ON \`${ERP}\`.* TO '${USUARIO}'@'localhost';
   ${[...actuales, ...nuevosGrant]
     .map((l) =>
       l
         .replace(/`mercaboy`/g, `\`${ERP}\``)
         .replace(/TO [`']erp_node[`']@[`']127\.0\.0\.1[`'].*$/, `TO '${USUARIO}'@'localhost';`),
     )
     .join('\n')}`,
);
const erpLimitado = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: USUARIO,
  password: CLAVE,
  database: ERP,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const dbErp = drizzle({ client: erpLimitado, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, erpLimitado as never);
const servicio = new PagosFacturasService(
  new PagosFacturasRepositorio(dbErp),
  transacciones,
  new ConstantesService(new ConstantesRepositorio(dbErp)),
  { licenciaContableNit: licencia } as never,
  new Reloj(),
);

let diferencias = 0;
for (const esc of escenarios) {
  const antesPhp = await maximos(php);
  const antesErp = await maximos(erp);
  const [fa] = (await php.query('SELECT fk_soc FROM llx_facture WHERE rowid = ?', [
    esc.facturas[0]!.id,
  ])) as unknown as [Array<{ fk_soc: number }>];
  const entrada = {
    usuario: 1,
    tercero: Number(fa[0]?.fk_soc),
    facturas: Object.fromEntries(esc.facturas.map((f) => [f.id, f.valor])),
    descuentos: Object.fromEntries(
      esc.facturas.filter((f) => f.descuento).map((f) => [f.id, f.descuento]),
    ),
    conceptoDescuento: esc.conceptoDescuento ?? '',
    cuenta: esc.cuenta,
    modo: esc.modo,
    fecha: '2026-12-01',
    numero: esc.numero ?? '',
    nota: esc.nota,
    cerrar: true,
  };
  const r = spawnSync('php83', ['sql/diagnostico/php/pago-factura-copia.php'], {
    env: { ...env, COPIA: PHP, DOCUMENTOS, ENTRADA: JSON.stringify(entrada) },
  });
  const salidaPhp = r.stdout.toString().trim();
  let salidaErp: unknown;
  try {
    salidaErp = await servicio.registrar(
      actor,
      {
        facturas: esc.facturas,
        idCuenta: esc.cuenta,
        modo: esc.modo,
        fecha: '2026-12-01',
        numero: esc.numero ?? '',
        nota: esc.nota,
        conceptoDescuento: esc.conceptoDescuento ?? '',
      },
      true,
    );
  } catch (e) {
    salidaErp = { error: (e as { getResponse?: () => unknown }).getResponse?.() ?? String(e) };
  }
  console.log(`\n=== ${esc.nombre}\n  PHP: ${salidaPhp}\n  ERP: ${JSON.stringify(salidaErp)}`);
  for (const t of TABLAS) {
    const a = await nuevas(php, antesPhp, t);
    const b = await nuevas(erp, antesErp, t);
    const ja = JSON.stringify(a);
    const jb = JSON.stringify(b);
    if (ja !== jb) {
      diferencias++;
      console.log(`  DIFERENCIA ${t}:\n    PHP ${ja}\n    ERP ${jb}`);
    } else {
      console.log(`  igual  ${t} (${a.length} filas)`);
    }
  }
  const sql =
    'SELECT rowid, paye, fk_statut, close_code, close_note, fk_user_closing, total_ht, total_ttc FROM llx_facture WHERE rowid IN (?) ORDER BY rowid';
  const ids = esc.facturas.map((f) => f.id);
  const [ea] = (await php.query(sql, [ids])) as unknown as [unknown[]];
  const [eb] = (await erp.query(sql, [ids])) as unknown as [unknown[]];
  if (JSON.stringify(ea) !== JSON.stringify(eb)) {
    diferencias++;
    console.log(`  DIFERENCIA facture: PHP ${JSON.stringify(ea)} ERP ${JSON.stringify(eb)}`);
  } else console.log('  igual  facture (estado)');
}
// ---------------------------------------------------------------- correcciones (solo erp-node)
// Factura de contado sin cuenta por cobrar abierta en su asiento: integros falla (consulta con
// ONLY_FULL_GROUP_BY); erp-node la toma de la plantilla contable. Dos pagos a la vez: uno solo.
const [sinAsiento] = (await erp.query(
  `SELECT f.rowid, f.total_ttc FROM llx_facture f
    WHERE f.fk_statut = 2 AND f.type = 0 AND NOT EXISTS (
      SELECT 1 FROM llx_integros_accounting_bookkeeping b WHERE b.fk_doc = f.rowid AND b.doc_type = 'customer_invoice')
    ORDER BY f.rowid DESC LIMIT 1`,
)) as unknown as [Array<{ rowid: number; total_ttc: string }>];
const fx = sinAsiento[0];
if (fx) {
  await erp.query('DELETE FROM llx_paiement_facture WHERE fk_facture = ?', [fx.rowid]);
  await erp.query('UPDATE llx_facture SET paye = 0, fk_statut = 1 WHERE rowid = ?', [fx.rowid]);
  const pagar = () =>
    servicio.registrar(
      actor,
      {
        facturas: [{ id: Number(fx.rowid), valor: String(fx.total_ttc) }],
        idCuenta: 12,
        modo: 'LIQ',
        fecha: '2026-12-01',
        nota: 'Concurrente',
      },
      true,
    );
  const demas = await servicio
    .registrar(
      actor,
      {
        facturas: [{ id: Number(fx.rowid), valor: String(Number(fx.total_ttc) + 1) }],
        idCuenta: 12,
        modo: 'LIQ',
        fecha: '2026-12-01',
      },
      true,
    )
    .then(() => 'pasó')
    .catch((e: { getStatus?: () => number }) => e.getStatus?.());
  const r = await Promise.allSettled([pagar(), pagar()]);
  const [cxc] = (await erp.query(
    "SELECT numero_compte, credit FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'recibo_caja' AND fk_doc = ? AND credit > 0",
    [fx.rowid],
  )) as unknown as [Array<{ numero_compte: string; credit: string }>];
  const ok =
    demas === 409 && r.filter((x) => x.status === 'fulfilled').length === 1 && cxc.length === 1;
  if (!ok) diferencias++;
  console.log(
    `\n=== correcciones en erp-node (factura ${fx.rowid}, de contado)\n  ${ok ? 'OK' : 'FALLA'}: pagar de más → ${String(demas)}; dos pagos a la vez → ${r.map((x) => x.status).join(', ')}; cuenta por cobrar de la plantilla: ${cxc.map((c) => c.numero_compte).join(', ') || 'ninguna'}`,
  );
}
await php.end();
await erp.end();
await erpLimitado.end();
mysql(`DROP USER IF EXISTS '${USUARIO}'@'localhost'`);
const reales = execFileSync('sh', [
  '-c',
  'sudo -n find /var/www/erp-mercaboy/erp/documents -newermt "-10 minutes" -type f | head -5',
])
  .toString()
  .trim();
if (reales) console.log(`\nATENCIÓN: archivos nuevos en documents reales:\n${reales}`);
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
