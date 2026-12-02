/**
 * Comparador de crear, editar, habilitar / deshabilitar y eliminar cuentas bancarias: integros
 * (php/bancos-edicion-copia.php, una operación por proceso) contra erp-node (BancosEdicionService),
 * cada uno en su COPIA de mercaboy con la misma secuencia. Tras cada operación compara la cuenta
 * (sin reloj ni usuarios de creación / modificación, que erp-node sí llena), sus campos adicionales,
 * etiquetas, movimientos (saldo inicial) y las filas nuevas de la auditoría global. Las correcciones
 * (docs/pendientes-equipo.md, bancos etapa 2) se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bancos-edicion.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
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
const { BancosEdicionRepositorio } =
  await import('../../libs/domain/src/bancos/bancos-edicion.repositorio.js');
const { BancosEdicionService } =
  await import('../../libs/domain/src/bancos/bancos-edicion.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_bancosed_php';
const COPIA_ERP = 'mercaboy_prueba_bancosed_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-bancosed');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `bancosed-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${copia}; CREATE DATABASE ${copia} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${copia} < ${volcado}`], {
    env: mysqlEnv,
  });
}
rmSync(volcado);

const pool = (database: string) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos (iguales en las dos)
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);
const co = Number((await q(dbPhp, "SELECT rowid FROM llx_c_country WHERE code = 'CO'"))[0]!.rowid);
const dep = Number(
  (
    await q(
      dbPhp,
      'SELECT d.rowid FROM llx_c_departements d JOIN llx_c_regions r ON r.code_region = d.fk_region WHERE r.fk_pays = ? ORDER BY d.rowid LIMIT 1',
      [co],
    )
  )[0]!.rowid,
);
const tercero = Number((await q(dbPhp, 'SELECT MIN(rowid) AS id FROM llx_societe'))[0]!.id);
const cats = (
  await q(dbPhp, 'SELECT rowid FROM llx_categorie WHERE type = 5 ORDER BY rowid LIMIT 2')
).map((r) => Number(r.rowid));
// Una factura de venta con la cuenta 3 (Efectivo): no puede pasar a "Egreso".
// Un movimiento real en la cuenta 2 (Daviplata), sin documentos.
for (const db of [dbPhp, dbErpPool]) {
  await db.query(
    'UPDATE llx_facture SET fk_account = 3 WHERE rowid = (SELECT m FROM (SELECT MIN(rowid) AS m FROM llx_facture) x)',
  );
  await db.query(
    "INSERT INTO llx_bank (datec, datev, dateo, amount, label, fk_account, fk_user_author, fk_type) VALUES (NOW(), '2026-11-20', '2026-11-20', 5000, 'Consignación', 2, 1, 'LIQ')",
  );
  await db.query("UPDATE llx_bank_account_extrafields SET tipo_cuenta = '3' WHERE fk_object = 3");
}

const base = {
  ref: 'BANCO PRUEBA',
  etiqueta: 'Banco de prueba',
  tipo: 0,
  moneda: 'COP',
  idPais: co,
  idDepartamento: dep,
  conciliable: true,
  url: 'https://banco.example.com',
  comentario: 'Cuenta del banco de pruebas',
  minimoPermitido: 0,
  minimoDeseado: 1500000,
  cuentaContable: '11050501',
  idDiario: 3,
  banco: 'Bancolombia',
  numero: '123-456789-01',
  bic: 'COLOCOBM',
  iban: '',
  direccionBanco: 'Calle 10 # 5-20',
  titular: 'Mercaboy SAS',
  direccionTitular: 'Carrera 7',
  codigoPostalTitular: '110111',
  ciudadTitular: 'Bogotá',
  idPaisTitular: co,
  uso: 3,
  medioPagoDian: '47',
  idTerceroBanco: tercero,
  categorias: [cats[0]!],
};
interface Op {
  nombre: string;
  op: 'add' | 'update' | 'estado' | 'delete';
  id?: number | 'nueva';
  datos?: Record<string, unknown>;
  habilitar?: boolean;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'crear con saldo inicial',
    op: 'add',
    datos: { ...base, saldoInicial: '150000.50', fechaSaldo: '2026-12-01' },
  },
  {
    nombre: 'editar nombre, banco, cuenta, etiquetas y uso',
    op: 'update',
    id: 'nueva',
    datos: {
      ...base,
      etiqueta: 'Banco de prueba (editada)',
      tipo: 1,
      numero: '999',
      cuentaContable: '11100501',
      idDiario: null,
      uso: 2,
      medioPagoDian: null,
      idTerceroBanco: null,
      categorias: [cats[1]!],
      minimoDeseado: 0,
    },
  },
  { nombre: 'deshabilitar', op: 'estado', id: 'nueva', habilitar: false },
  { nombre: 'habilitar', op: 'estado', id: 'nueva', habilitar: true },
  {
    nombre: 'Efectivo con facturas → uso Egreso',
    op: 'update',
    id: 3,
    datos: { ...base, ref: 'LIQ', etiqueta: 'Efectivo', tipo: 2, uso: 2, categorias: [] },
  },
  {
    nombre: 'eliminar la nueva',
    op: 'delete',
    id: 'nueva',
    esperada: 'Dolibarr deja huérfano el saldo inicial; erp-node lo borra',
  },
  {
    nombre: 'eliminar Daviplata (con un movimiento, sin documentos)',
    op: 'delete',
    id: 2,
    esperada: 'integros la elimina y deja su movimiento huérfano; erp-node la rechaza',
  },
];

const nuevas: Record<'php' | 'erp', number> = { php: 0, erp: 0 };
const idDe = (o: Op, quien: 'php' | 'erp') => (o.id === 'nueva' ? nuevas[quien] : (o.id ?? 0));
const php = (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/bancos-edicion-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS,
      OPERACION: JSON.stringify({ op: o.op, id: idDe(o, 'php'), datos: o.datos }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    status: number;
    msg: string;
    id: number;
  };
  if (o.op === 'add' && s.status === 1) nuevas.php = s.id;
  return s.status === 1 ? 'aceptada' : `rechazada: ${s.msg}`;
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new BancosEdicionService(
  new BancosEdicionRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  new ConstantesService(new ConstantesRepositorio(dbErp), {
    dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
  } as never),
  { listar: async () => ({ documentos: [] }) } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp = async (o: Op) => {
  try {
    const id = idDe(o, 'erp');
    if (o.op === 'add') nuevas.erp = (await servicio.crear(admin, o.datos)).id;
    else if (o.op === 'update') await servicio.editar(admin, id, o.datos);
    else if (o.op === 'estado') await servicio.estado(admin, id, !!o.habilitar);
    else await servicio.eliminar(admin, id);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

const estado = async (db: ReturnType<typeof pool>, id: number) => ({
  cuenta: (await q(db, 'SELECT * FROM llx_bank_account WHERE rowid = ?', [id])).map(
    ({ datec: _a, tms: _b, fk_user_author: _c, fk_user_modif: _d, ...resto }) => resto,
  ),
  extras: (await q(db, 'SELECT * FROM llx_bank_account_extrafields WHERE fk_object = ?', [id])).map(
    ({ rowid: _a, tms: _b, ...resto }) => resto,
  ),
  categorias: await q(
    db,
    'SELECT fk_categorie FROM llx_categorie_account WHERE fk_account = ? ORDER BY fk_categorie',
    [id],
  ),
  movimientos: await q(
    db,
    'SELECT label, amount, dateo, datev, fk_type, fk_user_author, rappro FROM llx_bank WHERE fk_account = ? ORDER BY rowid',
    [id],
  ),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
});

let diferencias = 0;
for (const o of OPS) {
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, idDe(o, 'php'));
  const se = await estado(dbErpPool, idDe(o, 'erp'));
  const respuesta =
    p.startsWith('aceptada') === e.startsWith('aceptada') &&
    (p === e || p.split(': ')[1] === e.split(': ')[1]);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = respuesta && distintos.length === 0;
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
  else if (o.esperada)
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`,
    );
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  }
}
const huerfanos = async (db: ReturnType<typeof pool>) =>
  (
    await q(
      db,
      'SELECT COUNT(*) AS n FROM llx_bank b LEFT JOIN llx_bank_account a ON a.rowid = b.fk_account WHERE a.rowid IS NULL',
    )
  )[0]!.n;
console.log(
  `\n  movimientos huérfanos: PHP ${String(await huerfanos(dbPhp))} · ERP ${String(await huerfanos(dbErpPool))}`,
);
await dbPhp.end();
await dbErpPool.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
