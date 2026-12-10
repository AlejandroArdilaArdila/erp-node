/**
 * Comparador de Gastos y viáticos GV4b (cobro del saldo por nómina): la clase real de
 * custom/gastosviaticos (ViaticosContabilidad: cobrarPorNomina, anularCobroNomina y
 * generarReintegro con cobro vigente, por php/viaticos-copia.php) contra erp-node
 * (CobroNominaViaticoService y PagosViaticoService con las deducciones programadas de nómina, con
 * los permisos de producción más los scripts de viáticos), cada lado en su copia, con los mismos
 * viáticos legalizados (cada lado con su desembolso y su nota). Compara si se acepta, el viático, la
 * deducción con sus cuotas y el historial. Una nómina validada sembrada igual en las dos copias
 * simula cuotas ya descontadas. Los montos de los textos se comparan sin su formato.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos-cobro-nomina.mts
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
const { CobroNominaViaticoService } =
  await import('../../libs/domain/src/viaticos/cobro-nomina-viatico.service.js');
const { DeduccionesProgramadasRepositorio } =
  await import('../../libs/domain/src/nomina/deducciones-programadas/deducciones-programadas.repositorio.js');
const { DeduccionesProgramadasService } =
  await import('../../libs/domain/src/nomina/deducciones-programadas/deducciones-programadas.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_viat_php';
const E = 'mercaboy_prueba_viat_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `viat-cobro-${process.pid}.sql`);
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
/** Viáticos aprobados; cada lado los desembolsa con su propio egreso y los legaliza con su nota. */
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
// [aprobado, gastado, legalizar]
const CASOS: Record<string, [number, number, boolean]> = {
  cobro: [300000, 200000, true],
  aplicado: [300000, 200000, true],
  resto: [300000, 200000, true],
  exceso: [100000, 130000, true],
  sinLegalizar: [300000, 200000, false],
};
for (const [k, [apr]] of Object.entries(CASOS)) await sembrar(k, apr);
await dbP.end();
copiar(P, E);

const dbFilasP = pool(P);
const dbFilasE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, [
  'sql/2026-12-10_viaticos-solicitudes.sql',
  'sql/2026-12-10_viaticos-gastos.sql',
  'sql/2026-12-10_viaticos-desembolso.sql',
]);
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
const deducciones = new DeduccionesProgramadasService(
  new DeduccionesProgramadasRepositorio(dbErp),
  constantes,
);
const pagos = new PagosViaticoService(
  pagosRepo,
  viaticosRepo,
  motor,
  new MotorRecibosCajaService(new MotorRecibosCajaRepositorio(dbErp), constantes, periodos, reloj),
  constantes,
  transacciones,
  reloj,
  deducciones,
);
const notasRepo = new NotasContablesRepositorio(dbErp);
const notas = new NotasContablesService(notasRepo, periodos, constantes, transacciones, reloj);
const generadas = new NotasGeneradasService(notasRepo, notas, periodos, constantes, reloj);
const legalizacion = new LegalizacionViaticoService(
  pagosRepo,
  viaticosRepo,
  new ViaticosService(viaticosRepo, constantes, reloj),
  generadas,
  notas,
  constantes,
  transacciones,
  reloj,
);
const cobro = new CobroNominaViaticoService(
  pagosRepo,
  viaticosRepo,
  deducciones,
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
/** "$100 000", "$ 100.000" y "$100000" quedan iguales. */
const sinFormato = (t: string) => t.replace(/\$\s?[\d.\s]+\d/g, (m) => `$${m.replace(/\D/g, '')}`);

const HOY = new Date().toLocaleDateString('sv-SE');
const viatico = async (d: Pool, id: number) => {
  const [v] = await q(
    d,
    `SELECT v.estado, v.fk_deduccion_nomina IS NOT NULL AS con_cobro, rc.ref AS recibo
       FROM llx_gastosviaticos_solicitud_viaticos v
       LEFT JOIN llx_integros_recibo_caja rc ON rc.rowid = v.fk_recibo_reintegro
      WHERE v.rowid = ?`,
    [id],
  );
  return v;
};
/** Última deducción del viático según su historial (vigente o anulada). */
const ultimaDeduccion = async (d: Pool, id: number) =>
  Number(
    (
      await q(
        d,
        `SELECT fk_doc FROM llx_gastosviaticos_historial
          WHERE fk_viatico = ? AND tipo_doc = 'deduccion_nomina' ORDER BY rowid DESC LIMIT 1`,
        [id],
      )
    )[0]?.fk_doc ?? 0,
  ) || null;
const deduccion = async (d: Pool, id: number | null) =>
  id
    ? {
        deduccion: await q(
          d,
          `SELECT label, value, active, global, fk_user, cuenta_contable
             FROM llx_c_deducciones_recurrentes WHERE rowid = ?`,
          [id],
        ),
        cuotas: await q(
          d,
          `SELECT DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS desde,
                  DATE_FORMAT(fecha_fin, '%Y-%m-%d') AS hasta, value, fk_user
             FROM llx_user_deductions WHERE fk_object = ? ORDER BY fecha_inicio`,
          [id],
        ),
      }
    : null;
const historial = async (d: Pool, id: number) =>
  (
    await q(
      d,
      `SELECT h.accion, h.detalle, h.tipo_doc, h.fk_user FROM llx_gastosviaticos_historial h
        WHERE h.fk_viatico = ? AND h.accion NOT IN ('desembolso', 'legaliza') ORDER BY h.rowid`,
      [id],
    )
  ).map((h) => ({ ...h, detalle: sinFormato(String(h.detalle)) }));

const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const okPhp = (r: Record<string, unknown> | null) => ({
  ok: r?.status === true || r?.status === 1,
  msg: sinFormato(String(r?.msg ?? r?.error ?? '')),
});
const okErp = async (p: Promise<unknown>) =>
  p.then(
    (r) => ({ ok: true, msg: sinFormato(String((r as { mensaje?: string }).mensaje ?? '')) }),
    (e: { getResponse?: () => { error: string }; message?: string }) => ({
      ok: false,
      msg: sinFormato(e.getResponse?.().error ?? String(e.message ?? e)),
    }),
  );

// ── Preparación: cada lado desembolsa, registra los mismos gastos y legaliza ─────────────────
for (const [k, [apr, gastado, legalizar]] of Object.entries(CASOS)) {
  const id = V[k]!;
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
    await d.query(
      `INSERT INTO llx_gastosviaticos_gastos (fk_solicitud, concepto, fecha, valor, base, evidencia,
         ubicacion, fk_cuenta_contable, fk_centro_costos, tipo_tercero, fk_tercero, gastos_sin_soporte, estado)
       VALUES (?, 'Gasto', ?, ?, 0, '[]', 0, ?, 0, 1, 0, 0, 1)`,
      [id, `${HOY} 07:00:00`, gastado, GASTO],
    );
  }
  if (!legalizar) continue;
  const lp = okPhp(php({ accion: 'legalizar', usuario: 1, id }));
  const le = await okErp(legalizacion.legalizar(admin, id, todo));
  if (!lp.ok || !le.ok) throw new Error(`Legalización de ${k}: PHP ${lp.msg} · ERP ${le.msg}`);
}

const resultado = async (
  nombre: string,
  clave: string,
  rp: unknown,
  re: unknown,
  esperada?: string,
) => {
  const id = V[clave]!;
  console.log(`  ${nombre}\n    PHP: ${JSON.stringify(rp)}\n    ERP: ${JSON.stringify(re)}`);
  comparar(`${nombre}: se acepta y mensaje`, rp, re, esperada);
  comparar(
    `${nombre}: viático`,
    await viatico(dbFilasP, id),
    await viatico(dbFilasE, id),
    esperada,
  );
  comparar(
    `${nombre}: deducción y cuotas`,
    await deduccion(dbFilasP, await ultimaDeduccion(dbFilasP, id)),
    await deduccion(dbFilasE, await ultimaDeduccion(dbFilasE, id)),
    esperada,
  );
  comparar(
    `${nombre}: historial`,
    await historial(dbFilasP, id),
    await historial(dbFilasE, id),
    esperada,
  );
};
const cobrar = async (
  nombre: string,
  clave: string,
  c: { desde: string; cuotas: number; autorizado: boolean },
  esperada?: string,
) => {
  const id = V[clave]!;
  const rp = okPhp(php({ accion: 'cobrarPorNomina', usuario: 1, id, ...c }));
  const re = await okErp(cobro.cobrar(admin, id, c, todo));
  await resultado(nombre, clave, rp, re, esperada);
};
const anular = async (nombre: string, clave: string, esperada?: string) => {
  const id = V[clave]!;
  const rp = okPhp(php({ accion: 'anularCobroNomina', usuario: 1, id }));
  const re = await okErp(cobro.anular(admin, id, todo));
  await resultado(nombre, clave, rp, re, esperada);
};
const pagarResto = async (nombre: string, clave: string, valor: number, esperada?: string) => {
  const id = V[clave]!;
  const rp = okPhp(
    php({ accion: 'reintegro', usuario: 1, id, fecha: HOY, metodos: [{ metodoId: BANCO, valor }] }),
  );
  const re = await okErp(
    pagos.reintegro(
      admin,
      id,
      { fecha: HOY, medios: [{ idCuenta: BANCO, valor: String(valor) }] },
      todo,
    ),
  );
  await resultado(nombre, clave, rp, re, esperada);
};
/** Nómina validada que ya descontó `valor` de la deducción del viático en el período de `desde`. */
const nominaValidada = async (clave: string, desde: string, hasta: string, valor: number) => {
  for (const d of [dbFilasP, dbFilasE]) {
    const idDed = await ultimaDeduccion(d, V[clave]!);
    const c = await d.getConnection();
    try {
      await c.query(`SET SESSION sql_mode = ''`);
      const [lt] = (await c.query(
        `INSERT INTO llx_liquidaciones_totales (fk_user_creat, ref, status, fechainicio) VALUES (1, 'NOM-PRUEBA', 2, ?)`,
        [desde],
      )) as unknown as [{ insertId: number }];
      const [nl] = (await c.query(
        `INSERT INTO llx_nomina_liquidador (fk_user_creat, status, fecha, periodo_inicio, periodo_fin,
           fecha_liquidacion, ref, fk_liquidaciones_totales) VALUES (1, 1, NOW(), ?, ?, ?, 'NL-PRUEBA', ?)`,
        [desde, hasta, hasta, lt.insertId],
      )) as unknown as [{ insertId: number }];
      await c.query(
        `INSERT INTO llx_deducciones (fk_user_creat, fk_user, fk_liquidacion, fk_c_deducciones_recurrentes, valor)
         VALUES (1, ?, ?, ?, ?)`,
        [A, nl.insertId, idDed, valor],
      );
    } finally {
      c.release();
    }
  }
};

console.log(`Cobro por nómina (solicitante ${A}, cxc ${CXC}, banco ${BANCO}, hoy ${HOY})`);
const C3 = { desde: HOY, cuotas: 3, autorizado: true };
await cobrar('sin legalizar: rechazado', 'sinLegalizar', C3);
await cobrar('sin saldo (gastó de más): rechazado', 'exceso', C3);
await cobrar('sin autorización: rechazado', 'cobro', { ...C3, autorizado: false });
await cobrar('25 cuotas: rechazado', 'cobro', { ...C3, cuotas: 25 });
await cobrar('sin desde: rechazado', 'cobro', { ...C3, desde: '' });
await anular('anular sin cobro: rechazado', 'cobro');
await cobrar('cobrar en 3 cuotas', 'cobro', C3);
await cobrar('cobrar otra vez: rechazado', 'cobro', C3);
await anular('anular el cobro', 'cobro');
await anular('anular otra vez: rechazado', 'cobro');
await cobrar('cobrar de nuevo en 1 cuota', 'cobro', { ...C3, cuotas: 1 });

await cobrar('cobrar en 2 cuotas', 'aplicado', { ...C3, cuotas: 2 });
const [p1] = (await q(
  dbFilasE,
  `SELECT DATE_FORMAT(fecha_inicio, '%Y-%m-%d') AS d, DATE_FORMAT(fecha_fin, '%Y-%m-%d') AS h
     FROM llx_user_deductions WHERE fk_object = ? ORDER BY fecha_inicio LIMIT 1`,
  [await ultimaDeduccion(dbFilasE, V.aplicado!)],
)) as [{ d: string; h: string }];
await nominaValidada('aplicado', p1.d, p1.h, 50000);
await anular('anular con una cuota ya descontada: rechazado', 'aplicado');
await pagarResto('pagar el resto por más de lo que falta: rechazado', 'aplicado', 100000);
await pagarResto('pagar el resto', 'aplicado', 50000);
await cobrar('cobrar tras pagar el resto: rechazado', 'aplicado', C3);

await cobrar('cobrar en 3 cuotas sin nómina', 'resto', C3);
await pagarResto('pagar todo el resto: quita las 3 cuotas', 'resto', 100000);

console.log(`\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([dbFilasP.end(), dbFilasE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
