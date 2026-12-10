/**
 * Comparador de Gastos y viáticos GV4a (legalizar y revertir la legalización): la clase real de
 * custom/gastosviaticos (ViaticosContabilidad: legalizar y revertirLegalizacion, por
 * php/viaticos-copia.php) contra erp-node (LegalizacionViaticoService con el motor de notas
 * generadas, con los permisos de producción más los scripts de viáticos), cada lado en su copia,
 * con los mismos viáticos desembolsados (cada lado con su desembolso) y los mismos gastos. Compara
 * si se acepta, el viático, la nota con sus movimientos y asiento, la auditoría y el historial.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos-legalizacion.mts
 *
 * SIN_GRANT=1 corre erp-node sin sql/2026-12-10_viaticos-legalizacion.sql.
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
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { EgresosProveedorRepositorio } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { EgresosLibresRepositorio } =
  await import('../../libs/domain/src/compras/egresos-libres.repositorio.js');
const { MotorEgresosService } =
  await import('../../libs/domain/src/compras/motor-egresos.service.js');
const { MotorRecibosCajaRepositorio } =
  await import('../../libs/domain/src/facturacion/motor-recibos-caja.repositorio.js');
const { MotorRecibosCajaService } =
  await import('../../libs/domain/src/facturacion/motor-recibos-caja.service.js');
const { existsSync } = await import('node:fs');
const { NotasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/notas-contables.repositorio.js');
const { NotasContablesService } =
  await import('../../libs/domain/src/contabilidad/notas-contables.service.js');
const { NotasGeneradasService } =
  await import('../../libs/domain/src/contabilidad/notas-generadas.service.js');
const { ViaticosService } = await import('../../libs/domain/src/viaticos/viaticos.service.js');
const { LegalizacionViaticoService } =
  await import('../../libs/domain/src/viaticos/legalizacion-viatico.service.js');
const { ViaticosRepositorio } =
  await import('../../libs/domain/src/viaticos/viaticos.repositorio.js');
const { PagosViaticoRepositorio } =
  await import('../../libs/domain/src/viaticos/pagos-viatico.repositorio.js');
const { PagosViaticoService } =
  await import('../../libs/domain/src/viaticos/pagos-viatico.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_viat_php';
const E = 'mercaboy_prueba_viat_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `viat-leg-${process.pid}.sql`);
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

// ── Siembra (en la copia PHP; luego se copia a la de erp-node) ──────────────────────────────
const dbP = pool(P);
const [A] = (
  await q(dbP, 'SELECT rowid FROM llx_user WHERE statut = 1 AND admin = 0 ORDER BY rowid LIMIT 1')
).map((f) => Number(f.rowid)) as [number];
const hoja = (cond: string) =>
  q(
    dbP,
    `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND ${cond}
       AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
     ORDER BY c.codigo LIMIT 1`,
  ).then((f) => String(f[0]?.codigo));
// La de anticipos a trabajadores: la de proveedores (INTEGROS_CUENTA_ANTICIPO_EGRESO) se prueba aparte.
const ANTICIPO = await hoja(`c.codigo LIKE '133015%'`);
const ANT_INTEGROS = String(
  (
    await q(
      dbP,
      `SELECT value FROM llx_const WHERE name = 'INTEGROS_CUENTA_ANTICIPO_EGRESO' LIMIT 1`,
    )
  )[0]?.value ?? '',
);
const EXCESO = await hoja(`(c.codigo LIKE '2335%' OR c.codigo LIKE '2380%')`);
const CXC = await hoja(`c.codigo LIKE '1365%'`);
const GASTO = await hoja(`c.fk_grupo_cuenta NOT IN (4,6,7,8,9,10,11) AND c.codigo LIKE '5%'`);
const GASTO2 = String(
  (
    await q(
      dbP,
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND c.codigo LIKE '5%' AND c.codigo <> ?
         AND c.fk_grupo_cuenta NOT IN (4,6,7,8,9,10,11)
         AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
       ORDER BY c.codigo DESC LIMIT 1`,
      [GASTO],
    )
  )[0]?.codigo,
);
const PADRE = String(
  (
    await q(
      dbP,
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND c.codigo LIKE '5%'
         AND EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
       ORDER BY c.codigo DESC LIMIT 1`,
    )
  )[0]?.codigo,
);
const PROV = Number(
  (await q(dbP, 'SELECT rowid FROM llx_societe WHERE fournisseur = 1 ORDER BY rowid LIMIT 1'))[0]
    ?.rowid,
);
const [banco] = await q(
  dbP,
  `SELECT ba.rowid FROM llx_bank_account ba
     INNER JOIN llx_cuentas_contables cc ON cc.codigo COLLATE utf8mb4_general_ci = ba.account_number COLLATE utf8mb4_general_ci
   WHERE ba.clos = 0 ORDER BY ba.rowid LIMIT 1`,
);
const BANCO = Number(banco?.rowid);
for (const [k, v] of [
  ['GASTOSVIATICOS_CUENTA_ANTICIPO', ANTICIPO],
  ['GASTOSVIATICOS_CUENTA_EXCESO', EXCESO],
  ['GASTOSVIATICOS_CUENTA_CXC', CXC],
]) {
  await dbP.query(`DELETE FROM llx_const WHERE name = ? AND entity IN (0, 1)`, [k]);
  await dbP.query(
    `INSERT INTO llx_const (name, entity, value, type, visible) VALUES (?, 1, ?, 'chaine', 0)`,
    [k, v],
  );
}

const V: Record<string, number> = {};
let n = 0;
/** Viáticos aprobados; cada lado los desembolsa con su propio egreso. */
const sembrar = async (clave: string, apr: number) => {
  n++;
  const r = (await dbP.query(
    `INSERT INTO llx_gastosviaticos_solicitud_viaticos (entity, fk_solicitante, fk_aprobador, ref,
       monto_solicitado, monto_aprobado, monto_gastado, monto_extendido, descripcion, fecha_solicitud,
       fecha_aprobacion, estado)
     VALUES (1, ?, 1, ?, ?, ?, 0, 0, ?, '2026-12-01 08:00:00', '2026-12-02 09:00:00', 2)`,
    [A, `VT2611-${String(n).padStart(4, '0')}`, apr, apr, `Viaje ${clave}`],
  )) as unknown as [{ insertId: number }];
  V[clave] = r[0].insertId;
};
const GASTOS: Record<string, Array<[string, number, number, number, number | null]>> = {
  // [cuenta, valor, base, tipo_tercero, fk_tercero]
  saldo: [
    [GASTO, 200000, 168067, 2, PROV],
    [GASTO2, 50000, 0, 1, 0],
  ],
  exceso: [[GASTO, 130000, 0, 1, A]],
  exacto: [
    [GASTO, 60000, 0, 1, 0],
    [GASTO2, 40000, 0, 2, PROV],
  ],
  sinGastos: [],
  malaCuenta: [[PADRE, 10000, 0, 1, 0]],
  gastoAnticipo: [[ANT_INTEGROS, 10000, 0, 1, 0]],
};
for (const k of Object.keys(GASTOS)) {
  await sembrar(k, k === 'saldo' ? 300000 : 100000);
}
await sembrar('aprobado', 100000);
await dbP.end();
copiar(P, E);

const dbFilasP = pool(P);
const dbFilasE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const previos = [
  'sql/2026-12-10_viaticos-solicitudes.sql',
  'sql/2026-12-10_viaticos-gastos.sql',
  'sql/2026-12-10_viaticos-desembolso.sql',
];
const NUEVO = 'sql/2026-12-10_viaticos-legalizacion.sql';
const limitado = usuarioLimitado(
  mysqlArgs,
  mysqlEnv,
  E,
  env.SIN_GRANT || !existsSync(NUEVO) ? previos : [...previos, NUEVO],
);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbServicios as never);
const reloj = new Reloj();
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const motor = new MotorEgresosService(
  new EgresosLibresRepositorio(dbErp),
  new EgresosProveedorRepositorio(dbErp),
  constantes,
  periodos,
  reloj,
);
const pagosRepo = new PagosViaticoRepositorio(dbErp);
const viaticosRepo = new ViaticosRepositorio(dbErp);
const pagos = new PagosViaticoService(
  pagosRepo,
  viaticosRepo,
  motor,
  new MotorRecibosCajaService(new MotorRecibosCajaRepositorio(dbErp), constantes, periodos, reloj),
  constantes,
  transacciones,
  reloj,
);
const notasRepo = new NotasContablesRepositorio(dbErp);
const notas = new NotasContablesService(notasRepo, periodos, constantes, transacciones, reloj);
const generadas = new NotasGeneradasService(notasRepo, notas, periodos, constantes, reloj);
const servicio = new LegalizacionViaticoService(
  pagosRepo,
  viaticosRepo,
  new ViaticosService(viaticosRepo, constantes, reloj),
  generadas,
  notas,
  constantes,
  transacciones,
  reloj,
);

const php = (o: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/viaticos-copia.php',
    ],
    { env: { ...env, COPIA: P, OPERACION: JSON.stringify(o) }, maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as Record<
    string,
    unknown
  >;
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

const RELOJ = [
  'rowid',
  'tms',
  'datec',
  'date_creation',
  'date_modif',
  'date_lim_reglement',
  'fk_bank',
  'linea_uid',
  // Los ids de la nota se corren: el intento que el PHP no pudo validar consumió uno.
  'fk_nota_contable',
  'piece_num',
  'fk_doc',
];
const sinReloj = (f: Filas, fuera: string[] = []) =>
  f.map((x) =>
    Object.fromEntries(Object.entries(x).filter(([k]) => ![...RELOJ, ...fuera].includes(k))),
  );
const HOY = new Date().toLocaleDateString('sv-SE');
const viatico = async (d: Pool, id: number) => {
  const [v] = await q(
    d,
    `SELECT v.estado, nc.ref AS nota, LEFT(v.fecha_cierre, 10) AS cierre, v.monto_gastado,
            v.monto_extendido
       FROM llx_gastosviaticos_solicitud_viaticos v
       LEFT JOIN llx_integros_notas_contables nc ON nc.rowid = v.fk_nota_legalizacion
      WHERE v.rowid = ?`,
    [id],
  );
  return v;
};
const nota = async (d: Pool, id: number | null) =>
  id
    ? {
        nota: sinReloj(
          await q(d, 'SELECT * FROM llx_integros_notas_contables WHERE rowid = ?', [id]),
        ),
        movimientos: sinReloj(
          await q(
            d,
            `SELECT * FROM llx_integros_nota_contable_movimientos WHERE fk_nota_contable = ?
              ORDER BY rowid`,
            [id],
          ),
        ),
        asiento: sinReloj(
          await q(
            d,
            `SELECT * FROM llx_integros_accounting_bookkeeping
              WHERE doc_type = 'nota_contable' AND piece_num = ?
              ORDER BY numero_compte, debit, credit, fk_tercero, label_operation`,
            [id],
          ),
        ),
      }
    : null;
const auditoria = async (d: Pool, id: number | null) =>
  q(
    d,
    `SELECT modulo, card, elementtype, fk_user, cambios FROM llx_integros_auditoria_cambios
      WHERE elementtype LIKE '%nota%' AND fk_element = ? ORDER BY rowid`,
    [id ?? 0],
  );
const historial = async (d: Pool, id: number) =>
  q(
    d,
    `SELECT h.accion, h.detalle, h.tipo_doc, h.fk_user FROM llx_gastosviaticos_historial h
      WHERE h.fk_viatico = ? AND h.accion <> 'desembolso' ORDER BY h.rowid`,
    [id],
  );
/** Última nota de legalización del viático según su historial (vigente o anulada). */
const ultimaNota = async (d: Pool, id: number) =>
  Number(
    (
      await q(
        d,
        `SELECT fk_doc FROM llx_gastosviaticos_historial WHERE fk_viatico = ? AND accion = 'legaliza' ORDER BY rowid DESC LIMIT 1`,
        [id],
      )
    )[0]?.fk_doc ?? 0,
  ) || null;

const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const okPhp = (r: Record<string, unknown> | null) => ({
  ok: r?.status === true || r?.status === 1,
  msg: String(r?.msg ?? r?.error ?? ''),
});
const okErp = async (p: Promise<unknown>) =>
  p.then(
    (r) => ({ ok: true, msg: String((r as { mensaje?: string }).mensaje ?? '') }),
    (e: { getResponse?: () => { error: string }; message?: string }) => ({
      ok: false,
      msg: e.getResponse?.().error ?? String(e.message ?? e),
    }),
  );

// ── Preparación: cada lado desembolsa con su egreso y registra los mismos gastos ────────────
for (const k of Object.keys(GASTOS)) {
  const id = V[k]!;
  const apr = k === 'saldo' ? 300000 : 100000;
  const rp = okPhp(
    php({
      accion: 'desembolsar',
      usuario: 1,
      id,
      fecha: HOY,
      metodos: [{ metodoId: BANCO, valor: apr }],
    }),
  );
  const re = await okErp(
    pagos.desembolsar(
      admin,
      id,
      { fecha: HOY, medios: [{ idCuenta: BANCO, valor: String(apr) }] },
      todo,
    ),
  );
  if (!rp.ok || !re.ok) throw new Error(`Desembolso de ${k}: PHP ${rp.msg} · ERP ${re.msg}`);
  for (const d of [dbFilasP, dbFilasE]) {
    for (const [cuenta, valor, base, tipo, tercero] of GASTOS[k]!) {
      await d.query(
        `INSERT INTO llx_gastosviaticos_gastos (fk_solicitud, concepto, fecha, valor, base, evidencia,
           ubicacion, fk_cuenta_contable, fk_centro_costos, tipo_tercero, fk_tercero, gastos_sin_soporte, estado)
         VALUES (?, ?, ?, ?, ?, '[]', 0, ?, 0, ?, ?, 0, 1)`,
        [id, `Gasto ${cuenta}`, `${HOY} 07:00:00`, valor, base, cuenta, tipo, tercero],
      );
    }
  }
}

async function accion(
  nombre: string,
  clave: string,
  tipo: 'legalizar' | 'revertirLegalizacion',
  esperada?: string,
) {
  const id = V[clave]!;
  const rp = okPhp(php({ accion: tipo, usuario: 1, id }));
  const re = await okErp(
    tipo === 'legalizar' ? servicio.legalizar(admin, id, todo) : servicio.revertir(admin, id, todo),
  );
  console.log(`  ${nombre}\n    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(`${nombre}: se acepta y mensaje`, rp, re, esperada);
  comparar(
    `${nombre}: viático`,
    await viatico(dbFilasP, id),
    await viatico(dbFilasE, id),
    esperada,
  );
  const [nP, nE] = [await ultimaNota(dbFilasP, id), await ultimaNota(dbFilasE, id)];
  comparar(
    `${nombre}: nota, movimientos y asiento`,
    await nota(dbFilasP, nP),
    await nota(dbFilasE, nE),
    esperada,
  );
  const [aP, aE] = [await auditoria(dbFilasP, nP), await auditoria(dbFilasE, nE)];
  comparar(`${nombre}: auditoría de la nota`, aP.length, aE.length, esperada);
  if (aP.length > 0 || aE.length > 0) {
    comparar(
      `${nombre}: detalle de la auditoría`,
      aP,
      aE,
      'el PHP crea la nota en borrador y audita solo la validación (ref, estado, asiento); el motor de notas generadas de erp-node la audita completa como creada y validada',
    );
  }
  comparar(
    `${nombre}: historial`,
    await historial(dbFilasP, id),
    await historial(dbFilasE, id),
    esperada,
  );
}

console.log(
  `Legalización (solicitante ${A}, proveedor ${PROV}, anticipo ${ANTICIPO}, cxc ${CXC}, exceso ${EXCESO}, hoy ${HOY})`,
);
await accion(
  'sin desembolsar: rechazado',
  'aprobado',
  'legalizar',
  'erp-node responde solo que no está desembolsado; el PHP agrega el resto de la revisión',
);
await accion('gasto con cuenta de subcuentas: rechazado', 'malaCuenta', 'legalizar');
await accion(
  'gasto en la cuenta de anticipos de proveedores: rechazado',
  'gastoAnticipo',
  'legalizar',
  'el PHP falla al validar la nota con «elige el proveedor del anticipo»; erp-node avisa qué cuenta cambiar',
);
await accion('revertir sin legalizar: rechazado', 'saldo', 'revertirLegalizacion');
await accion('legalizar con saldo a favor', 'saldo', 'legalizar');
await accion('legalizar otra vez: rechazado', 'saldo', 'legalizar');
await accion('legalizar con exceso', 'exceso', 'legalizar');
await accion('legalizar exacto', 'exacto', 'legalizar');
await accion('legalizar sin gastos', 'sinGastos', 'legalizar');
await accion('revertir la legalización', 'saldo', 'revertirLegalizacion');
await accion('revertir otra vez: rechazado', 'saldo', 'revertirLegalizacion');
await accion('legalizar de nuevo tras revertir', 'saldo', 'legalizar');
await accion('revertir el exacto', 'exacto', 'revertirLegalizacion');

console.log(`\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([dbFilasP.end(), dbFilasE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
