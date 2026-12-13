/**
 * Comparador del pago a entidades desde Provisiones (T5): custom/nomina
 * (ProvisionesPagosEntidades::pagar y ::anular, con php/nomina-pagos-entidades-copia.php) contra
 * erp-node (PagosEntidadesService, que usa el egreso libre ya comparado), cada uno en su COPIA y con
 * los permisos de producción. En un mes con nóminas validadas: paga todo a una entidad, abona a otra y
 * luego paga su saldo, intenta pagar de nuevo, prueba las validaciones, anula (dos veces y un egreso
 * ajeno) y vuelve a pagar lo anulado. Tras cada paso compara la respuesta, el egreso, sus medios, su
 * asiento, lo que mueve el banco y las filas de llx_nomina_provisiones_pagos.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-pagos-entidades.mts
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
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { EgresosProveedorRepositorio } =
  await import('../../libs/domain/src/compras/egresos-proveedor.repositorio.js');
const { EgresosProveedorService } =
  await import('../../libs/domain/src/compras/egresos-proveedor.service.js');
const { MotorEgresosService } =
  await import('../../libs/domain/src/compras/motor-egresos.service.js');
const { EgresosLibresRepositorio } =
  await import('../../libs/domain/src/compras/egresos-libres.repositorio.js');
const { EgresosLibresService } =
  await import('../../libs/domain/src/compras/egresos-libres.service.js');
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { ProvisionesRepositorio } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.repositorio.js');
const { ProvisionesService } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.service.js');
const { PagosEntidadesService } =
  await import('../../libs/domain/src/nomina/provisiones/pagos-entidades.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Decimal } = await import('../../libs/shared/src/dinero/decimal.js');
const { formatearFechaHora, Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const COPIA_PHP = 'mercaboy_prueba_pagent_php';
const COPIA_ERP = 'mercaboy_prueba_pagent_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-pagent-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-pagent-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// ---------------------------------------------------------------- copias idénticas
const volcado = join(tmpdir(), `pagent-cmp-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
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
const dbErpPool = pool(COPIA_ERP);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-05_facturas-proveedor-validar.sql',
  'sql/2026-12-05_egresos-proveedor.sql',
  'sql/2026-12-05_egresos-proveedor-anular.sql',
  'sql/2026-12-08_nomina-escrituras.sql',
  'sql/2026-12-09_nomina-pagos-entidades.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const almacenes = new AlmacenesService(new AlmacenesRepositorio(dbErp));
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const edicion = new FacturasProveedorEdicionService(
  new FacturasProveedorEdicionRepositorio(),
  new FacturasProveedorRepositorio(dbErp),
  new OrdenesCompraRepositorio(dbErp),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  almacenes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const motor = new MotorEgresosService(
  new EgresosLibresRepositorio(dbErp),
  new EgresosProveedorRepositorio(dbErp),
  constantes,
  periodos,
  reloj,
);
const servicio = new EgresosProveedorService(
  new EgresosProveedorRepositorio(dbErp),
  edicion,
  transacciones,
  constantes,
  periodos,
  reloj,
  motor,
);
const libres = new EgresosLibresService(
  new EgresosLibresRepositorio(dbErp),
  new EgresosProveedorRepositorio(dbErp),
  servicio,
  edicion,
  transacciones,
  constantes,
  periodos,
  reloj,
  motor,
);
const [usuario] = await q(dbPhp, 'SELECT login FROM llx_user WHERE rowid = 1');
const admin = { id: 1, login: String(usuario?.login), nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

const php = (metodo: string, o: Record<string, unknown>): Record<string, unknown> => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-pagos-entidades-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, ...o }) },
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as Record<
    string,
    unknown
  >;
};

let diferencias = 0;
let esperadas = 0;
const comparar = (que: string, a: unknown, b: unknown, esperada = false) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    console.log(`  igual ${que}`);
    return;
  }
  if (esperada) esperadas++;
  else diferencias++;
  console.log(
    `  ${esperada ? 'ESPERADA' : 'DIFERENCIA'} ${que}\n    php: ${ja.slice(0, 1200)}\n    erp: ${jb.slice(0, 1200)}`,
  );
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
const estadoEgreso = async (db: Pool, id: number) => ({
  egreso: sinReloj(
    await q(db, 'SELECT * FROM llx_integros_comprobantes_egresos WHERE rowid = ?', [id]),
  ),
  medios: sinReloj(
    await q(
      db,
      'SELECT * FROM llx_integros_comprobantes_egresos_metodos_pago WHERE fk_egreso = ? ORDER BY fk_metodo_pago',
      [id],
    ),
  ),
  asiento: sinReloj(
    await q(
      db,
      `SELECT numero_compte, CAST(debit AS DECIMAL(24,2)) d, CAST(credit AS DECIMAL(24,2)) c, tipo_tercero, fk_tercero,
         doc_ref, label_operation, fk_centro_costos FROM llx_integros_accounting_bookkeeping
       WHERE doc_type = 'certificado_egreso' AND fk_doc = ? ORDER BY numero_compte, debit, credit`,
      [id],
    ),
  ),
});
const banco = async (db: Pool) =>
  q(
    db,
    'SELECT fk_account, CAST(SUM(amount) AS DECIMAL(24,2)) AS total FROM llx_bank GROUP BY fk_account ORDER BY fk_account',
  );

const provisiones = new ProvisionesService(
  new ProvisionesRepositorio(dbErp, new BaseNominaRepositorio(dbErp)),
  transacciones,
  constantes,
  reloj,
);
const pagos = new PagosEntidadesService(
  provisiones,
  new ProvisionesRepositorio(dbErp, new BaseNominaRepositorio(dbErp)),
  libres,
  servicio,
  reloj,
  constantes,
  // Este comparador cubre pagar y anular (el excedente va al ajuste al peso o al concepto con las
  // cuentas de las constantes): la planilla, el motor y las notas solo los usan propuestaPila y el
  // cierre de diferencias, que no se comparan aquí.
  undefined as never,
  undefined as never,
  undefined as never,
  undefined as never,
  transacciones,
);
void todo;
const HOY = formatearFechaHora(reloj.ahora()).slice(0, 10);

const filasPagos = async (db: Pool) =>
  sinReloj(await q(db, 'SELECT * FROM llx_nomina_provisiones_pagos ORDER BY rowid'));
const mueve = (antes: Filas, despues: Filas) =>
  despues
    .map((d) => [
      d.fk_account,
      (
        Number(d.total) - Number(antes.find((a) => a.fk_account === d.fk_account)?.total ?? 0)
      ).toFixed(2),
    ])
    .filter(([, v]) => v !== '0.00');

// El mes: el primero con nóminas validadas y al menos dos entidades con saldo.
const [mesNomina] = await q(
  dbPhp,
  `SELECT YEAR(fechainicio) y, MONTH(fechainicio) m FROM llx_liquidaciones_totales
   WHERE status = 2 GROUP BY y, m ORDER BY y, m LIMIT 1`,
);
const anio = Number(mesNomina?.y);
const mes = Number(mesNomina?.m);
const [cuentaBanco] = await q(
  dbPhp,
  `SELECT ba.rowid FROM llx_bank_account ba WHERE ba.clos = 0 AND ba.account_number <> ''
   ORDER BY ba.rowid LIMIT 1`,
);
const idBanco = Number(cuentaBanco?.rowid);
const conSaldo = (await provisiones.entidadesDelMes(anio, mes)).filter((e) =>
  e.pendiente.mayorQue(Decimal.desdeTexto('1')),
);
if (!anio || !idBanco || conSaldo.length < 2)
  throw new Error('El banco de datos no tiene un mes con dos entidades por pagar o un banco');
const [a, b] = conSaldo;
const fechaPago = HOY >= `${anio}-${String(mes).padStart(2, '0')}-01` ? HOY : `${anio}-12-31`;
console.log(
  `Mes ${anio}-${mes}, banco ${idBanco}; ${a!.nombre} ${a!.pendiente.toString()}, ${b!.nombre} ${b!.pendiente.toString()}`,
);

const egresosPhp: number[] = [];
const egresosErp: number[] = [];
const pagar = async (
  que: string,
  e: { fk_soc: number },
  valor: string | null,
  medio: string | null,
  extra: { fecha?: string } = {},
) => {
  const fecha = extra.fecha ?? fechaPago;
  const bancoAntes = [await banco(dbPhp), await banco(dbErpPool)];
  const rp = php('pagar', {
    year: anio,
    month: mes,
    fk_soc: e.fk_soc,
    valor: valor ?? null,
    fecha,
    metodosPago: medio === null ? [] : [{ metodoId: idBanco, valor: Number(medio) }],
  });
  const re = await pagos.pagar(admin, {
    anio,
    mes,
    idTercero: e.fk_soc,
    valor: valor ?? '',
    fecha,
    metodosPago: medio === null ? [] : [{ idCuenta: idBanco, valor: medio }],
  });
  console.log(que);
  comparar(
    'respuesta',
    { status: rp.status, msg: rp.msg, ref: rp.ref ?? null },
    { status: re.status, msg: re.msg, ref: re.ref ?? null },
  );
  const idP = Number(rp.idEgreso ?? 0);
  const idE = Number(re.idEgreso ?? 0);
  if (idP) egresosPhp.push(idP);
  if (idE) egresosErp.push(idE);
  if (idP && idE)
    comparar(
      'egreso, medios y asiento',
      await estadoEgreso(dbPhp, idP),
      await estadoEgreso(dbErpPool, idE),
    );
  comparar(
    'banco (lo que mueve por cuenta)',
    mueve(bancoAntes[0]!, await banco(dbPhp)),
    mueve(bancoAntes[1]!, await banco(dbErpPool)),
  );
  comparar('pagos registrados', await filasPagos(dbPhp), await filasPagos(dbErpPool));
  return { idP, idE };
};
const anular = async (que: string, idP: number, idE: number) => {
  const bancoAntes = [await banco(dbPhp), await banco(dbErpPool)];
  const rp = php('anular', { fk_egreso: idP });
  const re = await pagos.anular(admin, idE);
  console.log(que);
  comparar('respuesta', { status: rp.status, msg: rp.msg }, re);
  if (idP && idE) {
    comparar(
      'egreso y asiento tras anular',
      await estadoEgreso(dbPhp, idP),
      await estadoEgreso(dbErpPool, idE),
    );
  }
  comparar(
    'banco (lo que mueve por cuenta)',
    mueve(bancoAntes[0]!, await banco(dbPhp)),
    mueve(bancoAntes[1]!, await banco(dbErpPool)),
  );
};

const total = (e: { pendiente: Decimal }) => e.pendiente.redondear(2).toString();
const tercio = (e: { pendiente: Decimal }) =>
  e.pendiente.dividir(Decimal.desdeTexto('3')).redondear(0).toString();

const p1 = await pagar('pagar todo a la primera entidad', a!, null, total(a!));
await pagar('pagarle de nuevo (sin saldo)', a!, null, total(a!));
const abono = tercio(b!);
await pagar('abono a la segunda entidad', b!, abono, abono);
const resto = b!.pendiente.restar(Decimal.desdeTexto(abono)).redondear(2).toString();
await pagar('el saldo de la segunda', b!, null, resto);
console.log('validaciones');
const c = conSaldo[2] ?? b!;
await pagar('  valor mayor que lo pendiente', c, '999999999', '999999999');
await pagar('  medios que no suman el valor', a!, '1000', '999');
await pagar('  valor en cero', a!, '0', '1');
await pagar('  sin medio de pago', a!, null, null);
await pagar('  fecha anterior al mes', a!, null, '1000', {
  fecha: `${mes === 1 ? anio - 1 : anio}-${String(mes === 1 ? 12 : mes - 1).padStart(2, '0')}-28`,
});
await anular('anular el pago de la primera', p1.idP, p1.idE);
await anular('anularlo otra vez', p1.idP, p1.idE);
const [ajeno] = await q(
  dbPhp,
  `SELECT ce.rowid FROM llx_integros_comprobantes_egresos ce
   WHERE NOT EXISTS (SELECT 1 FROM llx_nomina_provisiones_pagos pp WHERE pp.fk_egreso = ce.rowid)
   ORDER BY ce.rowid LIMIT 1`,
);
await anular(
  'anular un egreso ajeno',
  Number(ajeno?.rowid ?? 999999),
  Number(ajeno?.rowid ?? 999999),
);
await pagar('volver a pagar lo anulado', a!, null, total(a!));

await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
if (!env.CONSERVAR_COPIAS) {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`,
    ],
    { env: mysqlEnv },
  );
}
console.log(`\n${diferencias} diferencias, ${esperadas} esperadas`);
process.exit(diferencias ? 1 : 0);
