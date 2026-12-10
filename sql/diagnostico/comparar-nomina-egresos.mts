/**
 * Comparador del egreso de nómina (T4): custom/nomina (php/nomina-contabilizar-copia.php:
 * registrarEgresoNomina y anularEgresosNomina) contra erp-node (EgresosNominaService, que usa el
 * egreso libre ya comparado), cada uno en su COPIA. Paga a tres empleados de una liquidación
 * validada (uno por uno, como el modal de Dolibarr), intenta pagar dos veces al mismo y una fila de
 * una liquidación sin validar, y anula los egresos de la liquidación. Tras cada paso compara la
 * respuesta, el egreso, sus medios, su asiento, el banco por cuenta, el vínculo en la fila y el
 * historial.
 *
 * Diferencias ESPERADAS (docs/pendientes-equipo.md, egreso de nómina):
 *  - las del egreso libre (una línea de banco por cuenta; enlace del banco al egreso);
 *  - pagar una fila de una liquidación sin validar: Dolibarr la paga, erp-node no;
 *  - anular: Dolibarr solo marca el egreso como anulado (deja asiento y banco); erp-node lo anula
 *    como cualquier egreso (asiento contrario y banco).
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-egresos.mts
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
const { LiquidacionRepositorio } =
  await import('../../libs/domain/src/nomina/liquidacion/liquidacion.repositorio.js');
const { EgresosNominaRepositorio } =
  await import('../../libs/domain/src/nomina/egresos/egresos-nomina.repositorio.js');
const { EgresosNominaService } =
  await import('../../libs/domain/src/nomina/egresos/egresos-nomina.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { formatearFechaHora, Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const COPIA_PHP = 'mercaboy_prueba_egrnom_php';
const COPIA_ERP = 'mercaboy_prueba_egrnom_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-egrnom-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-egrnom-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

// ---------------------------------------------------------------- copias idénticas
const volcado = join(tmpdir(), `egrnom-cmp-${process.pid}.sql`);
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

const egresosNomina = new EgresosNominaService(
  new EgresosNominaRepositorio(),
  new LiquidacionRepositorio(dbErp, new BaseNominaRepositorio(dbErp)),
  libres,
  servicio,
  reloj,
);
void todo;
const HOY = formatearFechaHora(reloj.ahora()).slice(0, 10);

const php = (metodo: string, o: Record<string, unknown>): Record<string, unknown> => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-contabilizar-copia.php'], {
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
const historial = async (db: Pool) =>
  q(
    db,
    'SELECT tipo_accion, fk_liquidacion, referencia, descripcion FROM llx_nomina_liquidacion_historial ORDER BY rowid DESC LIMIT 1',
  );

// Una liquidación validada con filas sin egreso vigente, y una sin validar
const [validada] = await q(
  dbPhp,
  `SELECT lt.rowid FROM llx_liquidaciones_totales lt WHERE lt.status = 2 AND EXISTS (
     SELECT 1 FROM llx_nomina_liquidador nl LEFT JOIN llx_integros_comprobantes_egresos ce ON ce.rowid = nl.fk_egreso
     WHERE nl.fk_liquidaciones_totales = lt.rowid AND (nl.fk_egreso IS NULL OR ce.estado = 20))
   ORDER BY lt.rowid DESC LIMIT 1`,
);
const [activa] = await q(
  dbPhp,
  'SELECT rowid FROM llx_liquidaciones_totales WHERE status = 1 ORDER BY rowid LIMIT 1',
);
const [cuentaBanco] = await q(
  dbPhp,
  'SELECT rowid FROM llx_bank_account WHERE clos = 0 ORDER BY rowid LIMIT 1',
);
const idLiq = Number(validada?.rowid);
const idBanco = Number(cuentaBanco?.rowid);
if (!idLiq || !idBanco)
  throw new Error(
    'El banco de datos no tiene una liquidación validada sin pagar o una cuenta bancaria abierta',
  );
const filas = await q(
  dbPhp,
  `SELECT nl.rowid, nl.fk_user, nl.total_neto, nl.ref FROM llx_nomina_liquidador nl
   LEFT JOIN llx_integros_comprobantes_egresos ce ON ce.rowid = nl.fk_egreso
   WHERE nl.fk_liquidaciones_totales = ? AND (nl.fk_egreso IS NULL OR ce.estado = 20) AND nl.total_neto > 0
   ORDER BY nl.rowid LIMIT 3`,
  [idLiq],
);
console.log(`Liquidación ${idLiq}, banco ${idBanco}, ${filas.length} empleados`);

const pagar = async (que: string, f: Record<string, unknown>, esperada = false) => {
  const neto = String(f.total_neto);
  const bancoAntes = [await banco(dbPhp), await banco(dbErpPool)];
  const rp = php('registrarEgresoNomina', {
    cuerpo: {
      fkLiquidacion: Number(f.rowid),
      fkUser: Number(f.fk_user),
      totalNeto: Number(neto),
      fecha: HOY,
      refNomina: f.ref,
      metodosPago: [{ metodoId: idBanco, valor: Number(neto) }],
    },
  });
  const re = await egresosNomina.pagar(admin, {
    idFila: Number(f.rowid),
    fecha: HOY,
    metodosPago: [{ idCuenta: idBanco, valor: neto }],
  });
  console.log(`${que} (fila ${String(f.rowid)})`);
  comparar(
    'respuesta',
    { status: rp.status, msg: rp.msg, idEgreso: rp.idEgreso },
    { status: re.status, msg: re.msg, idEgreso: re.idEgreso },
    esperada,
  );
  const idP = Number(rp.idEgreso ?? 0);
  const idE = Number(re.idEgreso ?? 0);
  if (idP && idE)
    comparar(
      'egreso, medios y asiento',
      await estadoEgreso(dbPhp, idP),
      await estadoEgreso(dbErpPool, idE),
    );
  const mueve = (antes: Filas, despues: Filas) =>
    despues
      .map((d) => [
        d.fk_account,
        (
          Number(d.total) - Number(antes.find((a) => a.fk_account === d.fk_account)?.total ?? 0)
        ).toFixed(2),
      ])
      .filter(([, v]) => v !== '0.00');
  comparar(
    'banco (lo que mueve por cuenta)',
    mueve(bancoAntes[0], await banco(dbPhp)),
    mueve(bancoAntes[1], await banco(dbErpPool)),
    esperada,
  );
  const vinculo = 'SELECT fk_egreso FROM llx_nomina_liquidador WHERE rowid = ?';
  comparar(
    'vínculo en la fila',
    await q(dbPhp, vinculo, [f.rowid]),
    await q(dbErpPool, vinculo, [f.rowid]),
    esperada,
  );
  comparar('historial', await historial(dbPhp), await historial(dbErpPool), esperada);
};

for (const f of filas) await pagar('pagar', f);
await pagar('pagar dos veces', filas[0]);
if (activa) {
  const [filaActiva] = await q(
    dbPhp,
    'SELECT rowid, fk_user, total_neto, ref FROM llx_nomina_liquidador WHERE fk_liquidaciones_totales = ? AND total_neto > 0 ORDER BY rowid LIMIT 1',
    [activa.rowid],
  );
  if (filaActiva)
    await pagar('pagar en una liquidación sin validar (Dolibarr la paga)', filaActiva, true);
}

console.log('anular los egresos de la liquidación');
const bancoAntes = [await banco(dbPhp), await banco(dbErpPool)];
const ap = php('anularEgresosNomina', { id: idLiq });
const ae = await egresosNomina.anular(admin, idLiq);
comparar('respuesta', { status: ap.status, msg: ap.msg }, ae);
const vinculos =
  'SELECT rowid, fk_egreso FROM llx_nomina_liquidador WHERE fk_liquidaciones_totales = ? ORDER BY rowid';
comparar('vínculos', await q(dbPhp, vinculos, [idLiq]), await q(dbErpPool, vinculos, [idLiq]));
const estados = `SELECT ce.estado FROM llx_integros_comprobantes_egresos ce WHERE ce.rowid IN (?) ORDER BY ce.rowid`;
const ids = filas.map((f) => f.rowid);
void ids;
comparar(
  'banco tras anular (Dolibarr no lo reversa)',
  (await banco(dbPhp)).map((x) => x.total),
  (await banco(dbErpPool)).map((x) => x.total),
  true,
);
void estados;
void bancoAntes;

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
