/**
 * Comparador de provisiones (N4a): custom/nomina (php/nomina-provisiones-copia.php: ProvisionesApi y
 * supplies / updateSupplies de NominaApi) contra erp-node (ProvisionesService), cada uno en su COPIA.
 *
 * Lecturas (mismas respuestas, montos comparados como número a 2 decimales): stats de cada año,
 * listProvisiones (año, año y mes), detalle de cada mes con nómina y de cada una de sus liquidaciones,
 * auditoría (todos los meses y cada mes), pago a entidades de cada mes y el consolidado.
 * Escrituras (en el mismo orden en las dos copias): recalcular cada mes, recalcular todos, supplies
 * (después de guardar una nómina) y updateSupplies por id; tras cada una compara la respuesta, las
 * filas de llx_provisiones_empleador y el respaldo en llx_provisiones_empleador_hist (sin reloj).
 * La vista previa (updateSupplies html=1, una tabla HTML en PHP) se compara por sus valores.
 *
 * Diferencias esperadas (docs/pendientes-equipo.md, provisiones): `bancos` filtrados por la entidad
 * del usuario y los errores de validación como 400/404 en vez de status 0 / 300 dentro de un 200.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-provisiones.mts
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
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { ProvisionesRepositorio } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.repositorio.js');
const { ProvisionesService } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_provis_php';
const COPIA_ERP = 'mercaboy_prueba_provis_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `provis-${process.pid}.sql`);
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
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const servicio = new ProvisionesService(
  new ProvisionesRepositorio(dbErp, new BaseNominaRepositorio(dbErp)),
  transacciones,
  constantes,
  new Reloj(),
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, cuerpo: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-provisiones-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, cuerpo }) },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null');
};
/** El error de erp-node (HttpException) como respuesta, para compararlo. */
const erp = async (f: () => Promise<unknown>): Promise<unknown> => {
  try {
    return await f();
  } catch (e) {
    const r = (e as { getResponse?: () => unknown }).getResponse?.();
    if (r) return { excepcionErp: (e as { getStatus: () => number }).getStatus(), ...(r as object) };
    throw e;
  }
};

/** Números (o textos numéricos) a número con 2 decimales; null/'' iguales; claves ordenadas. */
const NUMERO = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
function normalizar(v: unknown): unknown {
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  if (typeof v === 'string' && NUMERO.test(v.trim())) return Math.round(Number(v) * 100) / 100;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (Array.isArray(v)) return v.map(normalizar);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, normalizar((v as Record<string, unknown>)[k])]),
    );
  }
  return v === '' ? null : v;
}

let diferencias = 0;
let esperadas = 0;
let comparaciones = 0;
/** Recorre los dos valores y reporta las rutas que difieren (hasta 12 por comparación). */
function comparar(que: string, a: unknown, b: unknown, ignorar: string[] = []) {
  comparaciones++;
  const difs: string[] = [];
  const recorrer = (x: unknown, y: unknown, ruta: string) => {
    if (difs.length >= 12) return;
    if (ignorar.some((i) => ruta === i || ruta.startsWith(`${i}.`) || ruta.startsWith(`${i}[`))) {
      return;
    }
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      if (Array.isArray(x) !== Array.isArray(y)) {
        difs.push(`${ruta}: php ${JSON.stringify(x).slice(0, 200)} | erp ${JSON.stringify(y).slice(0, 200)}`);
        return;
      }
      const claves = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of claves) {
        recorrer(
          (x as Record<string, unknown>)[k],
          (y as Record<string, unknown>)[k],
          Array.isArray(x) ? `${ruta}[${k}]` : ruta ? `${ruta}.${k}` : k,
        );
      }
      return;
    }
    if (JSON.stringify(x) !== JSON.stringify(y)) {
      difs.push(`${ruta}: php ${JSON.stringify(x)?.slice(0, 300)} | erp ${JSON.stringify(y)?.slice(0, 300)}`);
    }
  };
  recorrer(normalizar(a), normalizar(b), '');
  if (difs.length) {
    diferencias++;
    console.log(`  DIFERENCIA ${que}`);
    for (const d of difs) console.log(`    ${d}`);
  }
}
const esperada = (que: string) => {
  esperadas++;
  console.log(`  ESPERADA ${que}`);
};

// ─── Lecturas ──────────────────────────────────────────────────────────────

const meses = (
  await q(
    dbPhp,
    `SELECT DISTINCT YEAR(fechainicio) y, MONTH(fechainicio) m FROM llx_liquidaciones_totales
     ORDER BY y, m`,
  )
).map((f) => [Number(f.y), Number(f.m)] as [number, number]);
const anios = [...new Set(meses.map(([y]) => y))];
console.log(`Meses con nómina: ${meses.map(([y, m]) => `${y}-${m}`).join(', ')}`);

console.log('Lecturas');
for (const y of [...anios, anios[0] - 1]) {
  comparar(`stats ${y}`, php('stats', { year: y }), await servicio.estadisticas(y));
}
for (const cuerpo of [{ year: anios[0] }, ...meses.map(([y, m]) => ({ year: y, month: m })), {}]) {
  comparar(
    `listProvisiones ${JSON.stringify(cuerpo)}`,
    php('listProvisiones', cuerpo),
    await servicio.listar(cuerpo),
  );
}
for (const [y, m] of meses) {
  const dp = php('detalle', { year: y, month: m }) as { avisos_pila?: unknown[] };
  comparar(`detalle ${y}-${m}`, dp, await servicio.detalle(y, m, 0), ['avisos_pila']);
  if (dp.avisos_pila?.length) esperada(`detalle ${y}-${m}: cruce con la PILA (etapa 5, sin portar)`);
  const liqs = await q(
    dbPhp,
    'SELECT rowid FROM llx_liquidaciones_totales WHERE YEAR(fechainicio) = ? AND MONTH(fechainicio) = ?',
    [y, m],
  );
  for (const l of liqs) {
    const id = Number(l.rowid);
    comparar(
      `detalle ${y}-${m} liquidación ${id}`,
      php('detalle', { year: y, month: m, liquidacion: id }),
      await servicio.detalle(y, m, id),
    );
  }
  comparar(`auditoria ${y}-${m}`, php('auditoria', { year: y, month: m }), await servicio.auditoria(y, m));
  const pe = php('pagoEntidadesDatos', { year: y, month: m });
  comparar(
    `pagoEntidades ${y}-${m}`,
    pe,
    await servicio.pagoEntidades(usuario, y, m, true),
    ['bancos'],
  );
  esperada(`pagoEntidades ${y}-${m}: bancos filtrados por la entidad del usuario`);
}
comparar('auditoria (todos)', php('auditoria'), await servicio.auditoria(0, 0));
for (const anio of [...anios, 0]) {
  comparar(
    `consolidado ${anio}`,
    php('pagoEntidadesConsolidado', { anio }),
    await servicio.consolidado(anio, true),
  );
}
comparar(
  'detalle sin mes',
  php('detalle', { year: 2026 }),
  await erp(() => servicio.detalle(2026, 0, 0)),
  ['status', 'msg', 'excepcionErp', 'error', 'message', 'statusCode'],
);
esperada('detalle sin mes: 400 en vez de status 0');

// ─── Escrituras ────────────────────────────────────────────────────────────

const provisiones = async (db: Pool) =>
  q(
    db,
    `SELECT ref, CAST(fecha AS CHAR) fecha, pension, riesgos_laborales, total_neto,
       provision_vacaciones, sena, icbf, salud, caja_compensacion, prima_servicios, cesantias,
       interes_cesantias, total, fk_user_creat, fk_user_modif
     FROM llx_provisiones_empleador ORDER BY ref`,
  );
const historial = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT ref, CAST(fecha AS CHAR) fecha, datos_antes, datos_despues, origen, fk_user
       FROM llx_provisiones_empleador_hist ORDER BY rowid`,
    )
  ).map((f) => ({
    ...f,
    // El rowid de la fila y las marcas de tiempo del respaldo dependen del reloj y de la copia
    datos_antes: f.datos_antes
      ? Object.fromEntries(
          Object.entries(JSON.parse(String(f.datos_antes)) as Record<string, unknown>).filter(
            ([k]) => !['tms', 'datec', 'rowid'].includes(k),
          ),
        )
      : null,
    datos_despues: f.datos_despues ? JSON.parse(String(f.datos_despues)) : null,
  }));
const estadoTablas = async (que: string) => {
  comparar(`${que}: llx_provisiones_empleador`, await provisiones(dbPhp), await provisiones(dbErpPool));
  comparar(`${que}: llx_provisiones_empleador_hist`, await historial(dbPhp), await historial(dbErpPool));
};

console.log('Escrituras');
for (const [y, m] of meses) {
  comparar(
    `recalcular ${y}-${m}`,
    php('recalcular', { year: y, month: m }),
    await servicio.recalcular(usuario, { year: y, month: m }),
  );
  await estadoTablas(`recalcular ${y}-${m}`);
}
comparar('recalcular todos', php('recalcular', { todos: 1 }), await servicio.recalcular(usuario, { todos: 1 }));
await estadoTablas('recalcular todos');

const [y0, m0] = meses[meses.length - 1];
const inicio = `01/${String(m0).padStart(2, '0')}/${y0}`;
comparar(
  `supplies ${inicio}`,
  php('setSupplies', { starttimepayroll: inicio, status: 1 }),
  await servicio.recalcularPorNomina(usuario, { starttimepayroll: inicio, status: 1 }),
);
comparar(
  'supplies borrador',
  php('setSupplies', { starttimepayroll: inicio, status: 0 }),
  await servicio.recalcularPorNomina(usuario, { starttimepayroll: inicio, status: 0 }),
);
await estadoTablas('supplies');

for (const f of await q(dbPhp, 'SELECT rowid, ref FROM llx_provisiones_empleador ORDER BY ref')) {
  const idPhp = Number(f.rowid);
  const [e] = await q(dbErpPool, 'SELECT rowid FROM llx_provisiones_empleador WHERE ref = ?', [f.ref]);
  const idErp = Number(e?.rowid);
  // Vista previa: tabla HTML en PHP, conceptos en erp-node
  const html = String(php('updatesSupplies', { id: idPhp, html: 1 }));
  const valoresPhp = [...html.matchAll(/<td>([^<]+)<\/td><td>\$ ([^<]+)<\/td>/g)].map((x) => [
    x[1],
    // price() con separadores de miles de la configuración regional; el valor ya va al peso
    Number(x[2].replace(/[^\d,-]/g, '').replace(',', '.')),
  ]);
  const vista = await servicio.vistaPrevia(idErp);
  comparar(
    `vista previa ${String(f.ref)}`,
    valoresPhp,
    vista.conceptos.map((c) => [c.label, Number(c.valor)]),
  );
  comparar(
    `updateSupplies ${String(f.ref)}`,
    php('updatesSupplies', { id: idPhp }),
    await servicio.recalcularPorId(usuario, idErp),
  );
}
await estadoTablas('updateSupplies');

console.log(`\n${comparaciones} comparaciones, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
if (!env.CONSERVAR_COPIAS) {
  execFileSync(
    'mysql',
    [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`],
    { env: mysqlEnv },
  );
}
process.exit(diferencias ? 1 : 0);
