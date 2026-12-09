/**
 * Comparador de validar y contabilizar la nómina (y revertir): custom/nomina
 * (php/nomina-contabilizar-copia.php: generatePayrollAccountingEntries con y sin simular, y
 * revertirContabilidadNomina) contra erp-node (ContabilizarNominaService), cada uno en su COPIA con
 * las mismas liquidaciones. Recorre las liquidaciones por fecha, igual en las dos copias (los saldos
 * de provisión dependen de lo contabilizado antes):
 *   1. si está validada, la revierte (si un egreso lo impide, la deja activa a mano en las dos);
 *   2. simula la validación y compara estado, mensaje, errores y el resumen del asiento;
 *   3. la valida y compara las filas del libro (doc_type 'nomina'), el estado de la liquidación y
 *      de sus filas, y el historial.
 * Correcciones esperadas (docs/pendientes-equipo.md, nómina V1–V3): el mensaje cuando hay errores
 * de configuración (PHP lo deja vacío), las filas eliminadas (status 3) que PHP contabiliza y revive,
 * y el historial de revertir (PHP no lo deja).
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-contabilizar.mts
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
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { LiquidacionRepositorio } =
  await import('../../libs/domain/src/nomina/liquidacion/liquidacion.repositorio.js');
const { ProvisionesRepositorio } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.repositorio.js');
const { ProvisionesService } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.service.js');
const { AsientoNominaRepositorio } =
  await import('../../libs/domain/src/nomina/contabilidad/asiento-nomina.repositorio.js');
const { ContabilizarNominaService } =
  await import('../../libs/domain/src/nomina/contabilidad/contabilizar-nomina.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_asnom_php';
const COPIA_ERP = 'mercaboy_prueba_asnom_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `asnom-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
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

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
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
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-11-30_asientos-venta.sql',
  'sql/2026-12-08_nomina-escrituras.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const base = new BaseNominaRepositorio(dbErp);
const servicio = new ContabilizarNominaService(
  new AsientoNominaRepositorio(),
  new ProvisionesService(new ProvisionesRepositorio(dbErp, base), transacciones, constantes, reloj),
  new LiquidacionRepositorio(dbErp, base),
  new PeriodosCerradosService(new BloqueosPeriodosRepositorio(dbErp), constantes, transacciones),
  transacciones,
  reloj,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, id: number, simular = false): Record<string, unknown> => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-contabilizar-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, id, simular }) },
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as Record<
    string,
    unknown
  >;
};

let diferencias = 0;
let esperadas = 0;
/** Diferencia de dos multiconjuntos de filas (JSON): lo que sobra en cada lado. */
const compararLibro = (que: string, a: string[], b: string[], esperada = false) => {
  const resto = [...b];
  const soloA: string[] = [];
  for (const x of a) {
    const i = resto.indexOf(x);
    if (i >= 0) resto.splice(i, 1);
    else soloA.push(x);
  }
  if (soloA.length === 0 && resto.length === 0) return;
  if (esperada) {
    esperadas++;
    console.log(`  ESPERADA ${que}`);
    return;
  }
  diferencias++;
  const corto = (f: string) => {
    const o = JSON.parse(f) as Record<string, unknown>;
    return `${String(o.numero_compte)} ${String(o.sens)} ${String(o.debit)}/${String(o.credit)} t${String(o.tipo_tercero)}:${String(o.fk_tercero)} ${String(o.doc_ref)} "${String(o.label_operation)}" "${String(o.label_compte)}" cc${String(o.fk_centro_costos)}`;
  };
  console.log(`  DIFERENCIA ${que}: ${a.length} filas php, ${b.length} erp`);
  for (const f of soloA.slice(0, 15)) console.log(`    solo php: ${corto(f)}`);
  for (const f of resto.slice(0, 15)) console.log(`    solo erp: ${corto(f)}`);
};
const comparar = (que: string, a: unknown, b: unknown, esperada = false) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) return;
  if (esperada) {
    esperadas++;
    console.log(`  ESPERADA ${que}`);
    return;
  }
  diferencias++;
  console.log(`  DIFERENCIA ${que}\n    php: ${ja.slice(0, 1500)}\n    erp: ${jb.slice(0, 1500)}`);
};

/** Filas del libro del documento, sin reloj ni rowid, ordenadas (multiconjunto). */
const libro = async (db: Pool, id: number) =>
  (
    await q(
      db,
      `SELECT piece_num, CAST(doc_date AS CHAR) doc_date, doc_type, doc_ref, fk_doc, doc_amarre_ref,
         doc_amarre_type, fk_docdet, detalle, cantidad, tipo_tercero, fk_tercero, thirdparty_code,
         subledger_account, subledger_label, numero_compte, label_compte, label_operation,
         CAST(base AS DECIMAL(24,2)) base, CAST(debit AS DECIMAL(24,2)) debit,
         CAST(credit AS DECIMAL(24,2)) credit, montant, sens, fk_user_author, fk_user, code_journal,
         journal_label, fk_centro_costos, CAST(fecha_documento AS CHAR) fecha_documento
       FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'nomina' AND piece_num = ?`,
      [id],
    )
  )
    .map((f) => JSON.stringify(f))
    .sort();

const estado = async (db: Pool, id: number) => ({
  liquidacion: (
    await q(db, 'SELECT status FROM llx_liquidaciones_totales WHERE rowid = ?', [id])
  )[0],
  filas: await q(
    db,
    'SELECT rowid, status FROM llx_nomina_liquidador WHERE fk_liquidaciones_totales = ? ORDER BY rowid',
    [id],
  ),
  historial: (
    await q(
      db,
      `SELECT tipo_accion, referencia, CAST(periodo_inicio AS CHAR) ini, CAST(periodo_fin AS CHAR) fin,
         descripcion FROM llx_nomina_liquidacion_historial WHERE fk_liquidacion = ?
       ORDER BY rowid DESC LIMIT 1`,
      [id],
    )
  )[0],
});

/** El resultado de PHP en la forma del servicio (status 1/0, msg, errores, resumen). */
const normalizar = (r: Record<string, unknown>) => ({
  status: r.status === 1 || r.status === '1' || r.status === true ? 1 : 0,
  msg: r.msg,
  errores: r.errors ?? r.errores ?? null,
  resumen: r.resumen
    ? {
        lineas: Number((r.resumen as Record<string, unknown>).lineas),
        debito: Number((r.resumen as Record<string, unknown>).debito),
        credito: Number((r.resumen as Record<string, unknown>).credito),
      }
    : null,
  advertencias: r.advertencias ?? null,
});

const liquidaciones = await q(
  dbPhp,
  'SELECT rowid, ref, status FROM llx_liquidaciones_totales ORDER BY fechainicio, rowid',
);
for (const l of liquidaciones) {
  const id = Number(l.rowid);
  const eliminadas = Number(
    (
      await q(
        dbPhp,
        'SELECT COUNT(*) n FROM llx_nomina_liquidador WHERE fk_liquidaciones_totales = ? AND status = 3',
        [id],
      )
    )[0]?.n,
  );
  console.log(
    `Liquidación ${id} ${String(l.ref)} (status ${String(l.status)}, ${eliminadas} filas eliminadas)`,
  );

  if (Number(l.status) === 2) {
    const rp = php('revertirContabilidadNomina', id);
    const re = await servicio.revertir(usuario, id);
    comparar('revertir', { status: Number(rp.status), msg: rp.msg }, re);
    if (Number(rp.status) === 1) {
      const ep = await estado(dbPhp, id);
      const ee = await estado(dbErpPool, id);
      comparar('revertir: estado', ep.liquidacion, ee.liquidacion);
      comparar('revertir: filas', ep.filas, ee.filas);
      comparar('revertir: historial (PHP no lo deja)', ep.historial, ee.historial, true);
      compararLibro('revertir: libro', await libro(dbPhp, id), await libro(dbErpPool, id));
    } else {
      for (const db of [dbPhp, dbErpPool]) {
        await q(db, 'UPDATE llx_liquidaciones_totales SET status = 1 WHERE rowid = ?', [id]);
        await q(
          db,
          'UPDATE llx_nomina_liquidador SET status = 1 WHERE fk_liquidaciones_totales = ? AND status = 2',
          [id],
        );
      }
    }
  }

  const antesPhp = await libro(dbPhp, id);
  const antesErp = await libro(dbErpPool, id);
  const sp = normalizar(php('generatePayrollAccountingEntries', id, true));
  const se = await servicio.validar(usuario, id, true);
  const seN = {
    status: se.status,
    msg: se.msg,
    errores: 'errores' in se ? (se.errores ?? null) : null,
    resumen:
      'resumen' in se && se.resumen
        ? {
            lineas: se.resumen.lineas,
            debito: Number(se.resumen.debito),
            credito: Number(se.resumen.credito),
          }
        : null,
    advertencias: 'advertencias' in se ? se.advertencias : null,
  };
  const conErrores = sp.errores !== null;
  // Partida doble: erp-node agrega al mensaje los valores que PHP devuelve aparte.
  const conValores = (a: unknown, b: string) =>
    typeof a === 'string' &&
    a.startsWith('Error. No hay partida doble') &&
    b.startsWith(a.replace(/\.$/, ''));
  comparar('simular: status', sp.status, seN.status);
  comparar('simular: msg', sp.msg, seN.msg, conErrores || conValores(sp.msg, seN.msg));
  comparar('simular: errores', sp.errores, seN.errores, conValores(sp.msg, seN.msg));
  comparar('simular: resumen', sp.resumen, seN.resumen, eliminadas > 0);
  comparar('simular: advertencias', sp.advertencias, seN.advertencias);
  compararLibro('simular: no deja nada (php)', antesPhp, await libro(dbPhp, id));
  compararLibro('simular: no deja nada (erp)', antesErp, await libro(dbErpPool, id));

  const vp = normalizar(php('generatePayrollAccountingEntries', id));
  const ve = await servicio.validar(usuario, id);
  comparar('validar: status', vp.status, ve.status);
  comparar('validar: msg', vp.msg, ve.msg, conErrores || conValores(vp.msg, ve.msg));
  comparar(
    'validar: errores',
    vp.errores,
    'errores' in ve ? (ve.errores ?? null) : null,
    conValores(vp.msg, ve.msg),
  );
  comparar('validar: advertencias', vp.advertencias, 'advertencias' in ve ? ve.advertencias : null);
  compararLibro(
    'validar: libro',
    await libro(dbPhp, id),
    await libro(dbErpPool, id),
    eliminadas > 0,
  );
  const ep = await estado(dbPhp, id);
  const ee = await estado(dbErpPool, id);
  comparar('validar: estado', ep.liquidacion, ee.liquidacion);
  comparar('validar: filas', ep.filas, ee.filas, eliminadas > 0);
  comparar('validar: historial', ep.historial, ee.historial, eliminadas > 0);
  console.log(
    `  php: ${vp.status} ${String(vp.msg).slice(0, 120)} | erp: ${ve.status} ${ve.msg.slice(0, 120)}`,
  );
}

console.log(`\n${diferencias} diferencias, ${esperadas} esperadas`);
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
process.exit(diferencias ? 1 : 0);
