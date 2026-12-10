/**
 * Comparador de Gastos y viáticos GV3b (reintegro del saldo): la clase real de custom/gastosviaticos
 * (ViaticosContabilidad: generarReintegro y anularReintegro, por php/viaticos-copia.php) contra
 * erp-node (PagosViaticoService con el motor de recibos de caja, con los permisos de producción más
 * los scripts de viáticos), cada lado en su copia, con los mismos viáticos sembrados y las mismas
 * cuentas configuradas. Compara si se acepta, el viático, el recibo con sus medios, líneas y
 * asiento, lo que mueve el banco, la auditoría del recibo y el historial.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-viaticos-reintegro.mts
 *
 * SIN_GRANT=1 corre erp-node sin sql/2026-12-10_viaticos-reintegro.sql.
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
const volcado = join(tmpdir(), `viat-rei-${process.pid}.sql`);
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
const CXC = await hoja(`c.codigo LIKE '1365%'`);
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
const sembrar = async (
  clave: string,
  o: { estado: number; apr: number; gastado?: number; nota?: number; cobro?: number },
) => {
  n++;
  const r = (await dbP.query(
    `INSERT INTO llx_gastosviaticos_solicitud_viaticos (entity, fk_solicitante, fk_aprobador, ref,
       monto_solicitado, monto_aprobado, monto_gastado, monto_extendido, descripcion, fecha_solicitud,
       fecha_aprobacion, fecha_entrega_dinero, fecha_cierre, estado, fk_egreso, fk_nota_legalizacion,
       fk_deduccion_nomina)
     VALUES (1, ?, 1, ?, ?, ?, ?, ?, ?, '2026-12-01 08:00:00', '2026-12-02 09:00:00', ?, ?, ?, NULL, ?, ?)`,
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
      o.nota ?? null,
      o.cobro ?? null,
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
await sembrar('anticipo', { estado: 4, apr: 100000, gastado: 70000 });
await sembrar('cxc', { estado: 4, apr: 200000, gastado: 150000, nota: 999999 });
await sembrar('sinSaldo', { estado: 4, apr: 100000, gastado: 100000 });
await sembrar('desembolsado', { estado: 3, apr: 100000, gastado: 40000 });
await sembrar('cobro', { estado: 4, apr: 100000, gastado: 60000, cobro: 999999 });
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
const NUEVO = 'sql/2026-12-10_viaticos-reintegro.sql';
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
const servicio = new PagosViaticoService(
  new PagosViaticoRepositorio(dbErp),
  new ViaticosRepositorio(dbErp),
  motor,
  new MotorRecibosCajaService(new MotorRecibosCajaRepositorio(dbErp), constantes, periodos, reloj),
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
];
const sinReloj = (f: Filas, fuera: string[] = []) =>
  f.map((x) =>
    Object.fromEntries(Object.entries(x).filter(([k]) => ![...RELOJ, ...fuera].includes(k))),
  );
const viatico = async (d: Pool, id: number) => {
  const [v] = await q(
    d,
    'SELECT estado, fk_recibo_reintegro FROM llx_gastosviaticos_solicitud_viaticos WHERE rowid = ?',
    [id],
  );
  return v;
};
/** El recibo con sus medios, líneas y asiento (sin tipo_tercero: se compara aparte). */
const recibo = async (d: Pool, id: number | null) =>
  id
    ? {
        recibo: sinReloj(
          await q(d, 'SELECT * FROM llx_integros_recibo_caja WHERE rowid = ?', [id]),
        ),
        medios: sinReloj(
          await q(
            d,
            'SELECT * FROM llx_integros_recibo_caja_metodos_pago WHERE fk_recibo_caja = ? ORDER BY fk_metodo_pago',
            [id],
          ),
        ),
        lineas: sinReloj(
          await q(
            d,
            'SELECT * FROM llx_integros_recibo_caja_movimientos WHERE fk_recibo_caja = ? ORDER BY rowid',
            [id],
          ),
        ),
        detalle: sinReloj(
          await q(d, 'SELECT * FROM llx_integros_recibo_caja_detail WHERE fk_recibo_caja = ?', [
            id,
          ]),
        ),
        pagos: await q(
          d,
          'SELECT COUNT(*) AS n FROM llx_integros_paiement_rel WHERE tipo_documento = 0 AND fk_documento = ?',
          [id],
        ),
        asiento: sinReloj(
          await q(
            d,
            `SELECT * FROM llx_integros_accounting_bookkeeping
              WHERE doc_type = 'recibo_caja' AND piece_num = ? ORDER BY numero_compte, debit, credit`,
            [id],
          ),
          ['tipo_tercero'],
        ),
      }
    : null;
const tipoTercero = async (d: Pool, id: number | null) =>
  q(
    d,
    `SELECT DISTINCT tipo_tercero, fk_tercero FROM llx_integros_accounting_bookkeeping
      WHERE doc_type = 'recibo_caja' AND piece_num = ?`,
    [id ?? 0],
  );
const lineasBanco = async (d: Pool, id: number | null) =>
  sinReloj(
    await q(
      d,
      `SELECT b.*, bu.url_id, bu.url, bu.label AS url_label, bu.type FROM llx_bank b
         JOIN llx_bank_url bu ON bu.fk_bank = b.rowid
        WHERE bu.url_id = ? AND bu.type IN ('payment_recibo_libre', 'anulacion_recibo')
        ORDER BY b.rowid`,
      [id ?? 0],
    ),
  );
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
const auditoria = async (d: Pool, id: number | null) =>
  q(
    d,
    `SELECT modulo, card, elementtype, fk_user, cambios FROM llx_integros_auditoria_cambios
      WHERE elementtype = 'integros_recibo_caja' AND fk_element = ? ORDER BY rowid`,
    [id ?? 0],
  );
const historial = async (d: Pool, id: number) =>
  q(
    d,
    'SELECT accion, detalle, tipo_doc, fk_doc, fk_user FROM llx_gastosviaticos_historial WHERE fk_viatico = ? ORDER BY rowid',
    [id],
  );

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
const HOY = new Date().toLocaleDateString('sv-SE');
/** Último recibo de reintegro del viático según su historial (vigente o anulado). */
const ultimoRecibo = async (d: Pool, id: number) =>
  Number(
    (
      await q(
        d,
        `SELECT fk_doc FROM llx_gastosviaticos_historial WHERE fk_viatico = ? AND accion = 'reintegro' ORDER BY rowid DESC LIMIT 1`,
        [id],
      )
    )[0]?.fk_doc ?? 0,
  ) || null;

async function accion(
  nombre: string,
  clave: string,
  tipo: 'reintegro' | 'anularReintegro',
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
  const re = await okErp(
    tipo === 'reintegro'
      ? servicio.reintegro(
          admin,
          id,
          { fecha: pago?.fecha, medios: [{ idCuenta: BANCO, valor: String(pago?.valor) }] },
          todo,
        )
      : servicio.anularReintegro(admin, id, todo),
  );
  console.log(`  ${nombre}\n    PHP: ${rp.msg || 'ok'} · ERP: ${re.msg || 'ok'}`);
  comparar(`${nombre}: se acepta y mensaje`, rp, re, esperada);
  comparar(
    `${nombre}: viático`,
    await viatico(dbFilasP, id),
    await viatico(dbFilasE, id),
    esperada,
  );
  const [rcP, rcE] = [await ultimoRecibo(dbFilasP, id), await ultimoRecibo(dbFilasE, id)];
  comparar(
    `${nombre}: recibo, medios, líneas y asiento`,
    await recibo(dbFilasP, rcP),
    await recibo(dbFilasE, rcE),
    esperada,
  );
  if (rcP || rcE) {
    comparar(
      `${nombre}: tercero del asiento`,
      await tipoTercero(dbFilasP, rcP),
      await tipoTercero(dbFilasE, rcE),
      'el PHP lo deja como proveedor (tipo_tercero 2) con el id del usuario; erp-node como usuario (3)',
    );
  }
  comparar(
    `${nombre}: líneas de banco`,
    await lineasBanco(dbFilasP, rcP),
    await lineasBanco(dbFilasE, rcE),
    esperada,
  );
  comparar(
    `${nombre}: lo que mueve el banco`,
    mueve(antes[0]!, await bancoTotal(dbFilasP)),
    mueve(antes[1]!, await bancoTotal(dbFilasE)),
    esperada,
  );
  comparar(
    `${nombre}: auditoría del recibo`,
    await auditoria(dbFilasP, rcP),
    await auditoria(dbFilasE, rcE),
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
  `Reintegro (solicitante ${A}, banco ${BANCO}, anticipo ${ANTICIPO}, cxc ${CXC}, hoy ${HOY})`,
);
await accion('medios que no suman el saldo: rechazado', 'anticipo', 'reintegro', {
  fecha: HOY,
  valor: 20000,
});
await accion('fecha anterior al desembolso: rechazado', 'anticipo', 'reintegro', {
  fecha: '2026-12-01',
  valor: 30000,
});
await accion('sin saldo: rechazado', 'sinSaldo', 'reintegro', { fecha: HOY, valor: 1000 });
await accion('sin legalizar: rechazado', 'desembolsado', 'reintegro', {
  fecha: HOY,
  valor: 60000,
});
await accion('reintegro a anticipos', 'anticipo', 'reintegro', { fecha: HOY, valor: 30000 });
await accion('reintegro otra vez: rechazado', 'anticipo', 'reintegro', {
  fecha: HOY,
  valor: 30000,
});
await accion('reintegro a la cuenta por cobrar', 'cxc', 'reintegro', { fecha: HOY, valor: 50000 });
await accion('anular el reintegro', 'anticipo', 'anularReintegro');
await accion('anular otra vez: rechazado', 'anticipo', 'anularReintegro');
await accion('reintegro de nuevo tras anular', 'anticipo', 'reintegro', {
  fecha: HOY,
  valor: 30000,
});
// Al final: el PHP sí lo registra (toma un consecutivo) y erp-node lo deja en el ERP actual.
await accion(
  'con cobro por nómina',
  'cobro',
  'reintegro',
  { fecha: HOY, valor: 40000 },
  'el pago del resto de un cobro por nómina sigue en el ERP actual (también quita las cuotas de nómina)',
);

console.log(`\nResultado: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await Promise.all([dbFilasP.end(), dbFilasE.end(), dbServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
