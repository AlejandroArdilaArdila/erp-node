/**
 * Comparador de los movimientos de banco de las notas contables (retenciones fase 2c-1): integros
 * (php/nota-contable-copia.php: guardarNotaContable + validarPago, modificarPago y anularPago con
 * lib/nota_contable_banco.lib.php) contra erp-node (NotasContablesService), cada uno en su COPIA
 * de mercaboy, con los mismos pasos en el mismo orden. erp-node corre con el usuario MySQL
 * limitado (permisos de producción más los scripts de contabilidad).
 *
 *   N1: débito a una cuenta que comparten dos bancos (se elige uno), crédito a la cuenta de otro
 *       banco y crédito a una cuenta sin banco: al validar, dos movimientos de banco (llx_bank) con
 *       sus enlaces (bank_url); modificar los borra; validar de nuevo los vuelve a crear; anular
 *       los borra.
 *   N2: la cuenta compartida sin decir el banco: los dos la rechazan (integros al validar; erp-node
 *       al guardar el borrador).
 *
 * Compara los movimientos (monto, etiqueta, número, banco, fechas, tipo, conciliado, nota) y sus
 * enlaces (tipo, url, etiqueta y a qué apuntan) después de cada paso. Borra las copias al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-notas-banco.mts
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
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { NotasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/notas-contables.repositorio.js');
const { NotasContablesService } =
  await import('../../libs/domain/src/contabilidad/notas-contables.service.js');
const { formatearFechaHora, Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_notas_banco_php';
const COPIA_ERP = 'mercaboy_prueba_notas_banco_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-notas-banco-php');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCS_PHP, { recursive: true, force: true });
mkdirSync(DOCS_PHP, { recursive: true });

let limitadoCreado: { usuario: string } | null = null;
process.on('exit', () => {
  for (const c of [COPIA_PHP, COPIA_ERP]) {
    try {
      execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${c}`], {
        env: mysqlEnv,
      });
    } catch {
      console.error(`No se pudo borrar ${c}: bórrela a mano.`);
    }
  }
  if (limitadoCreado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitadoCreado.usuario);
  rmSync(DOCS_PHP, { recursive: true, force: true });
});

// ---------------------------------------------------------------- copias idénticas
const volcado = join(tmpdir(), `notas-banco-cmp-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const c of [COPIA_PHP, COPIA_ERP]) {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${c}; CREATE DATABASE ${c} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${c} < ${volcado}`], { env: mysqlEnv });
}
rmSync(volcado);

const pool = (database: string, usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: usuario,
    password: clave,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpRoot = pool(COPIA_ERP);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-06_contabilidad-parametrizacion.sql',
]);
limitadoCreado = limitado;
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const notas = new NotasContablesService(
  new NotasContablesRepositorio(dbErp),
  new PeriodosCerradosService(new BloqueosPeriodosRepositorio(dbErp), constantes, transacciones),
  constantes,
  transacciones,
  reloj,
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const HOY = formatearFechaHora(reloj.ahora()).slice(0, 10);

// ---------------------------------------------------------------- datos de la copia
const compartida = (
  await q(
    dbPhp,
    `SELECT TRIM(account_number) AS cuenta FROM llx_bank_account
     WHERE rappro = 1 AND clos = 0 AND TRIM(COALESCE(account_number, '')) <> ''
     GROUP BY TRIM(account_number) HAVING COUNT(*) > 1 ORDER BY cuenta LIMIT 1`,
  )
)[0]?.cuenta as string | undefined;
if (!compartida)
  throw new Error('La copia no tiene una cuenta contable compartida por dos bancos.');
const bancosCompartida = await q(
  dbPhp,
  `SELECT rowid, label FROM llx_bank_account WHERE rappro = 1 AND clos = 0
   AND TRIM(account_number) = ? ORDER BY rowid DESC`,
  [compartida],
);
const elegido = Number(bancosCompartida[0]?.rowid);
const unica = (
  await q(
    dbPhp,
    `SELECT TRIM(account_number) AS cuenta, MIN(rowid) AS id FROM llx_bank_account
     WHERE rappro = 1 AND clos = 0 AND TRIM(COALESCE(account_number, '')) <> ''
     GROUP BY TRIM(account_number) HAVING COUNT(*) = 1 ORDER BY cuenta LIMIT 1`,
  )
)[0] as { cuenta: string; id: string };
const sinBanco = (
  await q(
    dbPhp,
    `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND c.codigo LIKE '1305%'
     AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
     AND NOT EXISTS (SELECT 1 FROM llx_bank_account b WHERE TRIM(b.account_number) = c.codigo)
     ORDER BY c.codigo LIMIT 1`,
  )
)[0]?.codigo as string;
const tercero = Number(
  (
    await q(
      dbPhp,
      'SELECT rowid FROM llx_societe WHERE status = 1 AND client > 0 ORDER BY rowid LIMIT 1',
    )
  )[0]?.rowid,
);
console.log(
  `Cuenta compartida ${compartida} (banco ${elegido}), cuenta de un banco ${unica.cuenta} (${unica.id}), sin banco ${sinBanco}, tercero ${tercero}, fecha ${HOY}`,
);

// ---------------------------------------------------------------- pasos
interface L {
  cuenta: string;
  detalle: string;
  debito: string;
  credito: string;
  banco?: number;
}
const N1: L[] = [
  { cuenta: compartida, detalle: 'Abono de la red', debito: '1000', credito: '0', banco: elegido },
  { cuenta: unica.cuenta, detalle: 'Traslado', debito: '0', credito: '400' },
  { cuenta: sinBanco, detalle: 'Cartera', debito: '0', credito: '600' },
];
const N2: L[] = [
  { cuenta: compartida, detalle: 'Sin banco', debito: '50', credito: '0' },
  { cuenta: sinBanco, detalle: 'Cartera', debito: '0', credito: '50' },
];

function php(entrada: Record<string, unknown>): Record<string, unknown> {
  const r = spawnSync('php83', ['sql/diagnostico/php/nota-contable-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
    },
    encoding: 'utf8',
  });
  const linea = r.stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(linea) as Record<string, unknown>;
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-400)}`);
  }
}
const lineasPhp = (ls: L[]) =>
  ls.map((l) => ({
    socid: tercero,
    tipo_tercero: 2,
    cuentaContable: l.cuenta,
    detalle: l.detalle,
    descripcion: 'Comparador notas con banco',
    baseGravable: 0,
    debito: l.debito,
    credito: l.credito,
    ...(l.banco ? { fk_bank_account: l.banco } : {}),
  }));
const lineasErp = (ls: L[]) =>
  ls.map((l) => ({
    cuenta: l.cuenta,
    tipoTercero: 2,
    idTercero: tercero,
    base: '0',
    detalle: l.detalle,
    descripcion: 'Comparador notas con banco',
    debito: l.debito,
    credito: l.credito,
    idBanco: l.banco ?? null,
  }));

const banco = async (db: Pool, id: number) => {
  const movs = await q(
    db,
    `SELECT CAST(b.amount AS DECIMAL(24,2)) AS amount, b.label, b.num_chq, b.fk_account,
            DATE(b.dateo) AS dateo, DATE(b.datev) AS datev, b.fk_type, b.rappro, b.note
     FROM llx_bank b WHERE b.rowid IN (SELECT fk_bank FROM llx_bank_url
       WHERE type IN ('nota_contable', 'anulacion_nota') AND url_id = ?)
     ORDER BY b.fk_account, b.amount`,
    [id],
  );
  const enlaces = await q(
    db,
    `SELECT b.fk_account, CAST(b.amount AS DECIMAL(24,2)) AS amount, bu.type, bu.url, bu.label, bu.url_id
     FROM llx_bank_url bu JOIN llx_bank b ON b.rowid = bu.fk_bank
     WHERE bu.fk_bank IN (SELECT fk_bank FROM llx_bank_url
       WHERE type IN ('nota_contable', 'anulacion_nota') AND url_id = ?)
     ORDER BY b.fk_account, b.amount, bu.type`,
    [id],
  );
  return { movs, enlaces };
};

let fallas = 0;
const igual = (nombre: string, a: unknown, b: unknown) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    console.log(`✓ ${nombre}`);
  } else {
    fallas++;
    console.log(`✗ ${nombre}\n   integros: ${ja}\n   erp-node: ${jb}`);
  }
};

try {
  // N1: crear y validar
  const rp = php({ fecha: HOY, observacion: 'Comparador N1', lineas: lineasPhp(N1) });
  if (!rp.ok) throw new Error(`integros no validó N1: ${JSON.stringify(rp)}`);
  const idPhp = Number(rp.id);
  const borrador = await notas.guardar(actor, null, {
    fecha: HOY,
    observacion: 'Comparador N1',
    lineas: lineasErp(N1),
  });
  const v = await notas.validarNota(actor, borrador.id);
  igual('N1 referencia', rp.ref, v.ref);
  let a = await banco(dbPhp, idPhp);
  let b = await banco(dbErpRoot, v.id);
  igual('N1 validar: movimientos de banco', a.movs, b.movs);
  igual(
    'N1 validar: enlaces',
    a.enlaces.map((e) => ({ ...e, url_id: e.type === 'company' ? e.url_id : 'nota' })),
    b.enlaces.map((e) => ({ ...e, url_id: e.type === 'company' ? e.url_id : 'nota' })),
  );

  // Modificar: vuelve a borrador y borra los movimientos
  const mp = php({ modificar: idPhp });
  if (!mp.ok) throw new Error(`integros no modificó N1: ${JSON.stringify(mp)}`);
  await notas.modificar(actor, v.id);
  a = await banco(dbPhp, idPhp);
  b = await banco(dbErpRoot, v.id);
  igual('N1 modificar: sin movimientos', a.movs, b.movs);

  // Validar de nuevo
  const vp = php({ validar: idPhp });
  if (!vp.ok) throw new Error(`integros no revalidó N1: ${JSON.stringify(vp)}`);
  await notas.validarNota(actor, v.id);
  a = await banco(dbPhp, idPhp);
  b = await banco(dbErpRoot, v.id);
  igual('N1 revalidar: movimientos de banco', a.movs, b.movs);

  // Anular
  const ap = php({ anular: idPhp });
  if (!ap.ok) throw new Error(`integros no anuló N1: ${JSON.stringify(ap)}`);
  await notas.anular(actor, v.id);
  a = await banco(dbPhp, idPhp);
  b = await banco(dbErpRoot, v.id);
  igual('N1 anular: movimientos', a.movs, b.movs);

  // N2: cuenta compartida sin banco
  const r2 = php({ fecha: HOY, observacion: 'Comparador N2', lineas: lineasPhp(N2) });
  let errErp = '';
  try {
    await notas.guardar(actor, null, {
      fecha: HOY,
      observacion: 'Comparador N2',
      lineas: lineasErp(N2),
    });
  } catch (e) {
    errErp = String((e as { response?: { error?: string } }).response?.error ?? e);
  }
  igual('N2 rechazada por los dos', [r2.ok, true], [false, errErp.includes('varios bancos')]);
  console.log(
    `   integros: ${JSON.stringify((r2.r as { msg?: string } | undefined)?.msg ?? r2).slice(0, 220)}`,
  );
  console.log(`   erp-node: ${errErp}`);
} finally {
  await Promise.all([dbPhp.end(), dbErpRoot.end(), dbErpServicios.end()]);
}
console.log(fallas === 0 ? '\nComparador OK' : `\n${fallas} diferencia(s)`);
process.exit(fallas === 0 ? 0 : 1);
