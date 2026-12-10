/**
 * Comparador de Gastos y viáticos GV3a (desembolso y pago del exceso): la clase real de
 * custom/gastosviaticos (ViaticosContabilidad: desembolsar, anularDesembolso, pagarExceso y
 * anularExceso, por php/viaticos-copia.php) contra erp-node (PagosViaticoService con el motor de
 * egresos, con los permisos de producción más sql/2026-12-10_viaticos-desembolso.sql), cada lado en
 * su copia, con los mismos viáticos sembrados y las mismas cuentas configuradas. Compara si se
 * acepta, el viático, el egreso con sus medios y su asiento, lo que mueve el banco y el historial.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos-desembolso.mts
 *
 * SIN_GRANT=1 corre erp-node sin el script nuevo (debe fallar al escribir el historial).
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
const volcado = join(tmpdir(), `viat-des-${process.pid}.sql`);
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
const ANTICIPO = await hoja(`c.codigo LIKE '1330%'`);
const EXCESO = await hoja(`(c.codigo LIKE '2335%' OR c.codigo LIKE '2380%')`);
const GASTO = await hoja(`c.fk_grupo_cuenta NOT IN (4,6,7,8,9,10,11) AND c.codigo LIKE '5%'`);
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
]) {
  await dbP.query(`DELETE FROM llx_const WHERE name = ? AND entity IN (0, 1)`, [k]);
  await dbP.query(
    `INSERT INTO llx_const (name, entity, value, type, visible) VALUES (?, 1, ?, 'chaine', 0)`,
    [k, v],
  );
}

const V: Record<string, number> = {};
let n = 0;
const sembrar = async (clave: string, o: { estado: number; apr: number; gastado?: number }) => {
  n++;
  const r = (await dbP.query(
    `INSERT INTO llx_gastosviaticos_solicitud_viaticos (entity, fk_solicitante, fk_aprobador, ref,
       monto_solicitado, monto_aprobado, monto_gastado, monto_extendido, descripcion, fecha_solicitud,
       fecha_aprobacion, fecha_entrega_dinero, fecha_cierre, estado, fk_egreso)
     VALUES (1, ?, 1, ?, ?, ?, ?, ?, ?, '2026-12-01 08:00:00', '2026-12-02 09:00:00', ?, ?, ?, NULL)`,
    [
      A,
      `VT2611-${String(n).padStart(4, '0')}`,
      o.apr,
      o.apr,
      o.gastado ?? 0,
      Math.max((o.gastado ?? 0) - o.apr, 0),
      `Viaje ${clave}`,
      o.estado >= 3 ? '2026-12-03 10:00:00' : null,
      o.estado >= 4 ? '2026-12-04 11:00:00' : null,
      o.estado,
    ],
  )) as unknown as [{ insertId: number }];
  V[clave] = r[0].insertId;
  if (o.gastado) {
    await dbP.query(
      `INSERT INTO llx_gastosviaticos_gastos (fk_solicitud, concepto, fecha, valor, base, evidencia,
         ubicacion, fk_cuenta_contable, fk_centro_costos, tipo_tercero, fk_tercero, gastos_sin_soporte, estado)
       VALUES (?, 'Hotel', '2026-12-03 18:00:00', ?, 0, '[]', 0, ?, 0, 1, ?, 0, 1)`,
      [r[0].insertId, o.gastado, GASTO, A],
    );
  }
};
await sembrar('desembolsar', { estado: 2, apr: 300000 });
await sembrar('sumaMal', { estado: 2, apr: 200000 });
await sembrar('conGastos', { estado: 3, apr: 100000, gastado: 40000 });
await sembrar('exceso', { estado: 4, apr: 100000, gastado: 130000 });
await sembrar('sinExceso', { estado: 4, apr: 100000, gastado: 90000 });
await dbP.end();
copiar(P, E);

const dbFilasP = pool(P);
const dbFilasE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const previos = ['sql/2026-12-10_viaticos-solicitudes.sql', 'sql/2026-12-10_viaticos-gastos.sql'];
const limitado = usuarioLimitado(
  mysqlArgs,
  mysqlEnv,
  E,
  env.SIN_GRANT ? previos : [...previos, 'sql/2026-12-10_viaticos-desembolso.sql'],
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
const servicio = new PagosViaticoService(
  new PagosViaticoRepositorio(dbErp),
  new ViaticosRepositorio(dbErp),
  motor,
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

const sinReloj = (f: Filas, fuera: string[] = []) =>
  f.map((x) =>
    Object.fromEntries(
      Object.entries(x).filter(
        ([k]) =>
          ![
            'rowid',
            'tms',
            'datec',
            'date_creation',
            'date_modif',
            'datem',
            'date_valid',
            'fecha_creacion',
            'fecha_modificacion',
            'fecha_validacion',
            ...fuera,
          ].includes(k),
      ),
    ),
  );
const viatico = async (d: Pool, id: number) => {
  const [v] = await q(
    d,
    `SELECT estado, fk_egreso, fk_egreso_complemento, DATE(fecha_entrega_dinero) AS entrega
       FROM llx_gastosviaticos_solicitud_viaticos WHERE rowid = ?`,
    [id],
  );
  return v;
};
const egreso = async (d: Pool, id: number | null) =>
  id
    ? {
        egreso: sinReloj(
          await q(d, 'SELECT * FROM llx_integros_comprobantes_egresos WHERE rowid = ?', [id]),
        ),
        medios: sinReloj(
          await q(
            d,
            'SELECT * FROM llx_integros_comprobantes_egresos_metodos_pago WHERE fk_egreso = ? ORDER BY fk_metodo_pago',
            [id],
          ),
        ),
        lineas: sinReloj(
          await q(
            d,
            'SELECT * FROM llx_integros_comprobantes_egresos_movimientos WHERE fk_egreso = ? ORDER BY rowid',
            [id],
          ),
        ),
        detalle: sinReloj(
          await q(
            d,
            'SELECT * FROM llx_integros_comprobantes_egresos_detail WHERE fk_egreso = ? ORDER BY rowid',
            [id],
          ),
        ),
        asiento: await q(
          d,
          `SELECT numero_compte, CAST(debit AS DECIMAL(24,2)) d, CAST(credit AS DECIMAL(24,2)) c, tipo_tercero,
             fk_tercero, doc_ref, label_operation, DATE(doc_date) AS dia FROM llx_integros_accounting_bookkeeping
           WHERE doc_type = 'certificado_egreso' AND fk_doc = ? ORDER BY numero_compte, debit, credit, label_operation`,
          [id],
        ),
      }
    : null;
const bancoTotal = async (d: Pool) =>
  q(
    d,
    'SELECT fk_account, CAST(SUM(amount) AS DECIMAL(24,2)) AS total FROM llx_bank GROUP BY fk_account ORDER BY fk_account',
  );
const mueve = (antes: Filas, despues: Filas) =>
  despues
    .map((x) => [
      x.fk_account,
      (
        Number(x.total) - Number(antes.find((a) => a.fk_account === x.fk_account)?.total ?? 0)
      ).toFixed(2),
    ])
    .filter(([, v]) => v !== '0.00');
const historialCrudo = async (d: Pool, id: number) =>
  q(
    d,
    'SELECT accion, detalle, tipo_doc, fk_user FROM llx_gastosviaticos_historial WHERE fk_viatico = ? ORDER BY rowid',
    [id],
  );
/** Con el valor en dígitos: el PHP escribe el desembolso con price() ("$300 000"), erp-node "$ 300.000". */
const historial = async (d: Pool, id: number) =>
  (await historialCrudo(d, id)).map((h) => ({
    ...h,
    detalle: String(h.detalle).replace(/\$[\s  ]?[\d.\s  ]*\d/g, (m) => `$${m.replace(/\D/g, '')}`),
  }));

const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const okPhp = (r: Record<string, unknown> | null) => ({
  ok: r?.status === true || r?.status === 1,
  msg: String(r?.msg ?? r?.error ?? ''),
});
const okErp = async (p: Promise<unknown>) =>
  p.then(
    () => ({ ok: true, msg: '' }),
    (e: { getResponse?: () => { error: string }; message?: string }) => ({
      ok: false,
      msg: e.getResponse?.().error ?? String(e.message ?? e),
    }),
  );
const HOY = new Date().toLocaleDateString('sv-SE');

async function accion(
  nombre: string,
  clave: string,
  tipo: 'desembolsar' | 'anularDesembolso' | 'pagarExceso' | 'anularExceso',
  pago?: { fecha: string; valor: number },
  esperada?: string,
) {
  const id = V[clave]!;
  const antes = [await bancoTotal(dbFilasP), await bancoTotal(dbFilasE)];
  const rp = okPhp(
    php({
      accion: tipo,
      usuario: 1,
      id,
      fecha: pago?.fecha,
      metodos: pago ? [{ metodoId: BANCO, valor: pago.valor }] : [],
    }),
  );
  const cuerpo = pago
    ? { fecha: pago.fecha, medios: [{ idCuenta: BANCO, valor: String(pago.valor) }] }
    : {};
  const re = await okErp(
    tipo === 'desembolsar'
      ? servicio.desembolsar(admin, id, cuerpo, todo)
      : tipo === 'pagarExceso'
        ? servicio.pagarExceso(admin, id, cuerpo, todo)
        : tipo === 'anularDesembolso'
          ? servicio.anularDesembolso(admin, id, todo)
          : servicio.anularExceso(admin, id, todo),
  );
  console.log(`  ${nombre}\n    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  const vp = await viatico(dbFilasP, id);
  const ve = await viatico(dbFilasE, id);
  const doc = (v: Record<string, unknown> | undefined) =>
    Number((tipo.includes('Exceso') ? v?.fk_egreso_complemento : v?.fk_egreso) ?? 0) || null;
  comparar(`${nombre}: se acepta`, rp.ok, re.ok, esperada);
  comparar(`${nombre}: viático`, vp, ve, esperada);
  comparar(
    `${nombre}: egreso, medios, líneas y asiento`,
    await egreso(dbFilasP, doc(vp)),
    await egreso(dbFilasE, doc(ve)),
    esperada,
  );
  comparar(
    `${nombre}: banco`,
    mueve(antes[0]!, await bancoTotal(dbFilasP)),
    mueve(antes[1]!, await bancoTotal(dbFilasE)),
    esperada,
  );
  comparar(
    `${nombre}: historial`,
    await historial(dbFilasP, id),
    await historial(dbFilasE, id),
    esperada,
  );
}

console.log(
  `Desembolso y exceso (solicitante ${A}, banco ${BANCO}, anticipo ${ANTICIPO}, exceso ${EXCESO}, hoy ${HOY})`,
);
await accion('desembolsar', 'desembolsar', 'desembolsar', { fecha: HOY, valor: 300000 });
comparar(
  'texto del historial del desembolso',
  await historialCrudo(dbFilasP, V.desembolsar!),
  await historialCrudo(dbFilasE, V.desembolsar!),
  'el PHP escribe el valor con price() ("$300 000"); erp-node como el resto del módulo ("$ 300.000")',
);
await accion('desembolsar otra vez: rechazado', 'desembolsar', 'desembolsar', {
  fecha: HOY,
  valor: 300000,
});
await accion('medios que no suman el aprobado: rechazado', 'sumaMal', 'desembolsar', {
  fecha: HOY,
  valor: 150000,
});
await accion('fecha anterior a la aprobación: rechazado', 'sumaMal', 'desembolsar', {
  fecha: '2026-12-01',
  valor: 200000,
});
await accion('anular el desembolso con gastos: rechazado', 'conGastos', 'anularDesembolso');
await accion('anular el desembolso', 'desembolsar', 'anularDesembolso');
// El egreso anulado: estado y asiento tras la anulación.
{
  const ultimo = async (d: Pool) =>
    Number(
      (
        await q(
          d,
          `SELECT fk_doc FROM llx_gastosviaticos_historial WHERE fk_viatico = ? AND accion = 'desembolso' ORDER BY rowid DESC LIMIT 1`,
          [V.desembolsar],
        )
      )[0]?.fk_doc,
    );
  comparar(
    'el egreso anulado (estado y asiento)',
    await egreso(dbFilasP, await ultimo(dbFilasP)),
    await egreso(dbFilasE, await ultimo(dbFilasE)),
  );
}
await accion('volver a desembolsar tras anular', 'desembolsar', 'desembolsar', {
  fecha: HOY,
  valor: 300000,
});
await accion('pagar el exceso', 'exceso', 'pagarExceso', { fecha: HOY, valor: 30000 });
await accion('pagar el exceso otra vez: rechazado', 'exceso', 'pagarExceso', {
  fecha: HOY,
  valor: 30000,
});
await accion('pagar exceso sin haber gastado de más: rechazado', 'sinExceso', 'pagarExceso', {
  fecha: HOY,
  valor: 10000,
});
await accion('anular el pago del exceso', 'exceso', 'anularExceso');
await accion('anular un exceso que ya no está vigente: rechazado', 'exceso', 'anularExceso');

console.log(`\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([dbFilasP.end(), dbFilasE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
