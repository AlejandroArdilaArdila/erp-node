/**
 * Comparador de separar una liquidación por centro de costo (T3): custom/nomina
 * (php/nomina-contabilizar-copia.php: separarPorCentroCostoPrevia y separarPorCentroCosto) contra
 * erp-node (SepararCentroCostoService), cada uno en su COPIA. mercaboy no tiene centros de costo: el
 * comparador crea el mismo árbol en las dos copias (Administración con un hijo, y Ventas) y los
 * asigna a los empleados. Casos: liquidación validada, empleados sin centro de costo, centro de
 * costo con liquidación propia en el período y la separación completa (encabezados, filas movidas,
 * totales e historial).
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-separar.mts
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
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { LiquidacionRepositorio } =
  await import('../../libs/domain/src/nomina/liquidacion/liquidacion.repositorio.js');
const { SepararCentroCostoRepositorio } =
  await import('../../libs/domain/src/nomina/liquidacion/separar-centro-costo.repositorio.js');
const { SepararCentroCostoService } =
  await import('../../libs/domain/src/nomina/liquidacion/separar-centro-costo.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_sepcc_php';
const COPIA_ERP = 'mercaboy_prueba_sepcc_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `sepcc-${process.pid}.sql`);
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
  'sql/2026-12-08_nomina-escrituras.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const base = new BaseNominaRepositorio(dbErp);
const servicio = new SepararCentroCostoService(
  new SepararCentroCostoRepositorio(),
  new LiquidacionRepositorio(dbErp, base),
  transacciones,
  reloj,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, id: number): Record<string, unknown> => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-contabilizar-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, id }) },
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as Record<
    string,
    unknown
  >;
};

let diferencias = 0;
const numeros = (v: unknown): unknown =>
  typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))
    ? Math.round(Number(v) * 100) / 100
    : Array.isArray(v)
      ? v.map(numeros)
      : v && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, numeros((v as Record<string, unknown>)[k])]),
          )
        : v;
const comparar = (que: string, a: unknown, b: unknown) => {
  const ja = JSON.stringify(numeros(a));
  const jb = JSON.stringify(numeros(b));
  if (ja === jb) {
    console.log(`  igual ${que}`);
    return;
  }
  diferencias++;
  console.log(`  DIFERENCIA ${que}\n    php: ${ja.slice(0, 1500)}\n    erp: ${jb.slice(0, 1500)}`);
};
const ambas = async (s: string) => {
  await q(dbPhp, s);
  await q(dbErpPool, s);
};
const estado = async (db: Pool) => ({
  liquidaciones: await q(
    db,
    `SELECT rowid, ref, status, fk_centro_costo, fk_user_creat, CAST(fechainicio AS CHAR) ini,
       CAST(fechafin AS CHAR) fin, salariosdevengados, pagosnetos, salud, auxtransporte
     FROM llx_liquidaciones_totales ORDER BY rowid`,
  ),
  filas: await q(
    db,
    'SELECT rowid, fk_liquidaciones_totales, status FROM llx_nomina_liquidador ORDER BY rowid',
  ),
  historial: await q(
    db,
    `SELECT tipo_accion, fk_liquidacion, referencia, CAST(periodo_inicio AS CHAR) ini,
       CAST(periodo_fin AS CHAR) fin, descripcion, fk_user
     FROM llx_nomina_liquidacion_historial ORDER BY rowid DESC LIMIT 6`,
  ),
});
const caso = async (que: string, id: number) => {
  comparar(`${que}: previa`, php('separarPorCentroCostoPrevia', id), await servicio.previa(id));
  // Al fallar, PHP devuelve también los ids de las filas de cada grupo (no se exponen: corrección)
  const sp = php('separarPorCentroCosto', id) as { grupos?: Array<Record<string, unknown>> };
  for (const g of sp.grupos ?? []) delete g.filas;
  comparar(`${que}: separar`, sp, await servicio.separar(usuario, id));
  comparar(`${que}: estado`, await estado(dbPhp), await estado(dbErpPool));
};

// Árbol de centros de costo igual en las dos copias
await ambas(`INSERT INTO llx_integros_centros_costos (rowid, fk_padre, titulo, descripcion) VALUES
  (901, NULL, 'Administración', ''), (902, 901, 'Contabilidad', ''), (903, NULL, 'Ventas', '')`);
const [liq] = await q(
  dbPhp,
  'SELECT rowid FROM llx_liquidaciones_totales WHERE status = 1 ORDER BY fechainicio DESC, rowid DESC LIMIT 1',
);
const [validada] = await q(
  dbPhp,
  'SELECT rowid FROM llx_liquidaciones_totales WHERE status = 2 ORDER BY rowid LIMIT 1',
);
const id = Number(liq.rowid);
console.log(`Liquidación ${id}`);

await caso('validada', Number(validada.rowid));
await caso('sin centros de costo', id);

// La mitad en Contabilidad (hijo de Administración), un tercio en Administración, el resto en Ventas
await ambas(`UPDATE llx_user_extrafields ue
  INNER JOIN llx_nomina_liquidador nl ON nl.fk_user = ue.fk_object AND nl.fk_liquidaciones_totales = ${id}
  SET ue.fk_centro_costo = CASE MOD(ue.fk_object, 3) WHEN 0 THEN 902 WHEN 1 THEN 901 ELSE 903 END`);
await ambas(`UPDATE llx_user_extrafields ue
  INNER JOIN llx_nomina_liquidador nl ON nl.fk_user = ue.fk_object AND nl.fk_liquidaciones_totales = ${id}
  SET ue.fk_centro_costo = NULL WHERE ue.fk_object = (SELECT m FROM (SELECT MIN(fk_user) m FROM llx_nomina_liquidador WHERE fk_liquidaciones_totales = ${id}) x)`);
await caso('un empleado sin centro de costo', id);
await ambas(
  `UPDATE llx_user_extrafields SET fk_centro_costo = 903 WHERE fk_centro_costo IS NULL AND fk_object IN (SELECT fk_user FROM llx_nomina_liquidador WHERE fk_liquidaciones_totales = ${id})`,
);

// Ventas ya tiene liquidación propia en el período
await ambas(`INSERT INTO llx_liquidaciones_totales (ref, fechainicio, fechafin, status, fk_centro_costo, tms, fk_user_creat)
  SELECT 'PRUEBA-VENTAS', fechainicio, fechafin, 1, 903, '2026-01-01 00:00:00', 1 FROM llx_liquidaciones_totales WHERE rowid = ${id}`);
await caso('centro de costo con liquidación propia', id);
await ambas("DELETE FROM llx_liquidaciones_totales WHERE ref = 'PRUEBA-VENTAS'");

await caso('separación completa', id);

console.log(`\n${diferencias} diferencias`);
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
