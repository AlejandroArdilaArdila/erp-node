/**
 * Comparador de Gastos y viáticos GV5 (configuración): las páginas reales admin/setup.php y
 * admin/permisos.php de custom/gastosviaticos (por php/viaticos-admin-copia.php) contra erp-node
 * (ConfiguracionViaticoService y GruposPermisosService.titularesDeModulo, con los permisos de
 * producción), cada lado en su copia. Compara el estado de cada cuenta, las constantes que quedan
 * guardadas y quién tiene cada permiso.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos-config.mts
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
const { ViaticosRepositorio } =
  await import('../../libs/domain/src/viaticos/viaticos.repositorio.js');
const { ConfiguracionViaticoService } =
  await import('../../libs/domain/src/viaticos/configuracion-viatico.service.js');
const { GruposPermisosRepositorio } =
  await import('../../libs/domain/src/auth/grupos-permisos.repositorio.js');
const { GruposPermisosService } =
  await import('../../libs/domain/src/auth/grupos-permisos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_viat_php';
const E = 'mercaboy_prueba_viat_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `viat-config-${process.pid}.sql`);
const copiar = (de: string, a: string) => {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${de} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${a}; CREATE DATABASE ${a} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${a} < ${volcado}`], { env: mysqlEnv });
  rmSync(volcado);
};
let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarLimitado();
  rmSync(join(tmpdir(), 'documentos-prueba-viaticos'), { recursive: true, force: true });
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}; DROP DATABASE IF EXISTS ${E}`],
      { env: mysqlEnv },
    );
  }
};
process.on('exit', limpiar);
copiar(ORIGEN, P);

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const q = async (d: Pool, s: string, p: unknown[] = []) =>
  ((await d.query(s, p)) as unknown as [Filas])[0];

// ── Siembra: un grupo con dos permisos del módulo y un usuario con uno directo ─────────────
const dbP = pool(P);
const hoja = (cond: string) =>
  q(
    dbP,
    `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND ${cond}
       AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
     ORDER BY c.codigo LIMIT 1`,
  ).then((f) => String(f[0]?.codigo));
const ANT = await hoja(`c.codigo LIKE '133015%'`);
const CXC = await hoja(`c.codigo LIKE '1365%'`);
const EXC = await hoja(`(c.codigo LIKE '2335%' OR c.codigo LIKE '2380%')`);
const PADRE = String(
  (
    await q(
      dbP,
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND c.codigo LIKE '1365%'
         AND EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
       ORDER BY c.codigo LIMIT 1`,
    )
  )[0]?.codigo,
);
const ids = (
  await q(
    dbP,
    `SELECT id, subperms FROM llx_rights_def WHERE module = 'gastosviaticos' AND entity = 1
      AND subperms IN ('aprobar_viatico', 'ver_todos_viaticos', 'save_viatico')`,
  )
).reduce<Record<string, number>>((m, f) => ({ ...m, [String(f.subperms)]: Number(f.id) }), {});
const [g] = (await dbP.query(
  `INSERT INTO llx_usergroup (nom, entity, datec) VALUES ('Viáticos prueba', 1, NOW())`,
)) as unknown as [{ insertId: number }];
for (const k of ['aprobar_viatico', 'ver_todos_viaticos']) {
  await dbP.query(
    `INSERT INTO llx_usergroup_rights (entity, fk_usergroup, fk_id) VALUES (1, ?, ?)`,
    [g.insertId, ids[k]],
  );
}
const [u] = await q(dbP, 'SELECT rowid FROM llx_user WHERE admin = 0 ORDER BY rowid LIMIT 1');
await dbP.query(`DELETE FROM llx_user_rights WHERE fk_user = ? AND fk_id = ?`, [
  u?.rowid,
  ids.save_viatico,
]);
await dbP.query(`INSERT INTO llx_user_rights (entity, fk_user, fk_id) VALUES (1, ?, ?)`, [
  u?.rowid,
  ids.save_viatico,
]);
for (const k of [
  'GASTOSVIATICOS_CUENTA_ANTICIPO',
  'GASTOSVIATICOS_CUENTA_CXC',
  'GASTOSVIATICOS_CUENTA_EXCESO',
  'GASTOSVIATICOS_DIAS_ALERTA_LEGALIZAR',
]) {
  await dbP.query(`DELETE FROM llx_const WHERE name = ?`, [k]);
}
await dbP.end();
copiar(P, E);

const dbFilasP = pool(P);
const dbFilasE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, []);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbServicios as never);
const config = new ConfiguracionViaticoService(
  new ViaticosRepositorio(dbErp),
  constantes,
  transacciones,
);
const grupos = new GruposPermisosService(
  new GruposPermisosRepositorio(dbErp),
  {} as never,
  transacciones,
  new Reloj(),
);
const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };

const php = (o: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/viaticos-admin-copia.php',
    ],
    { env: { ...env, COPIA: P, PETICION: JSON.stringify(o) }, maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as {
    tabla: string[][];
    mensajes: Record<string, string[]> | null;
  };
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb && !esperada) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})${ja === jb ? ' [ahora iguales]' : ''}`);
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 2500)}\n      ERP ${jb.slice(0, 2500)}`);
  }
};
const constantesGuardadas = (d: Pool) =>
  q(
    d,
    `SELECT name, value, entity, type FROM llx_const
      WHERE name LIKE 'GASTOSVIATICOS\\_%' ORDER BY name, entity`,
  );
/** Estado de cada cuenta como lo pinta setup.php: el error o "código - nombre". */
const estadosPhp = () =>
  php({ pagina: 'setup.php' })
    .tabla.slice(0, 3)
    .map((f) => f[2]);
const estadosErp = async () =>
  (await config.leer(admin)).cuentas.map((c) => c.error || `${c.codigo} - ${c.nombre}`);

const guardar = async (
  nombre: string,
  cuentas: Record<string, string>,
  dias: number,
  esperada?: string,
) => {
  const rp = php({
    pagina: 'setup.php',
    post: { action: 'guardar', ...cuentas, GASTOSVIATICOS_DIAS_ALERTA_LEGALIZAR: dias },
  });
  const msgP = [...(rp.mensajes?.mesgs ?? []), ...(rp.mensajes?.errors ?? [])].join(' ');
  const msgE = await config.guardar(admin, { cuentas, diasAlerta: dias }).then(
    (r) => r.mensaje,
    (e: { getResponse?: () => { error: string } }) => e.getResponse?.().error ?? String(e),
  );
  console.log(`  ${nombre}\n    PHP: ${msgP}\n    ERP: ${msgE}`);
  comparar(`${nombre}: mensaje`, msgP, msgE, esperada);
  comparar(
    `${nombre}: constantes guardadas`,
    await constantesGuardadas(dbFilasP),
    await constantesGuardadas(dbFilasE),
    esperada,
  );
  comparar(`${nombre}: estado de las cuentas`, estadosPhp(), await estadosErp(), esperada);
};

console.log(`Configuración (anticipos ${ANT}, cxc ${CXC}, exceso ${EXC}, padre ${PADRE})`);
comparar('sin configurar: estado de las cuentas', estadosPhp(), await estadosErp());
const TODAS = {
  GASTOSVIATICOS_CUENTA_ANTICIPO: ANT,
  GASTOSVIATICOS_CUENTA_CXC: CXC,
  GASTOSVIATICOS_CUENTA_EXCESO: EXC,
};
await guardar('guardar las tres cuentas y 20 días', TODAS, 20);
await guardar('quitar la cuenta por pagar', { ...TODAS, GASTOSVIATICOS_CUENTA_EXCESO: '' }, 20);
await guardar(
  'días fuera de rango',
  { ...TODAS, GASTOSVIATICOS_CUENTA_CXC: '' },
  0,
  'el PHP guarda las cuentas y luego rechaza los días (queda a medias); erp-node no guarda nada',
);
await guardar(
  'cuenta con subcuentas',
  { ...TODAS, GASTOSVIATICOS_CUENTA_CXC: PADRE },
  15,
  'el PHP la guarda y solo después muestra el error; erp-node la rechaza',
);

// ── Permisos ────────────────────────────────────────────────────────────────────────────────
const tPhp = php({ pagina: 'permisos.php' }).tabla.map((f) => [f[0], f[1], f[2]]);
const p = config.permisos(admin, await grupos.titularesDeModulo('gastosviaticos', 1));
const tErp = p.permisos.map((x) => {
  const quien = [
    ...(x.grupos.length ? [`Grupos: ${x.grupos.join(', ')}`] : []),
    ...(x.usuarios ? [`${x.usuarios} usuario(s) directo(s)`] : []),
  ];
  return [
    x.titulo,
    x.explicacion || '—',
    quien.length ? quien.join(' | ') : 'Nadie (solo administradores)',
  ];
});
comparar('permisos: qué permite cada uno y quién lo tiene', tPhp, tErp);

console.log(`\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([dbFilasP.end(), dbFilasE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
