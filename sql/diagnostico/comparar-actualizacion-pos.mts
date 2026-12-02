/**
 * Comparador de Actualización del POS: integros (php/actualizacion-pos-copia.php, el código real de
 * actualizacionPos.php, una acción por proceso) contra erp-node (ActualizacionPosWebService), cada uno
 * en su COPIA de mercaboy. Compara las constantes POS_UPDATE_*, el historial (sin fechas), el aviso a
 * las cajas y las filas nuevas de la auditoría (la hora de "notificada" se normaliza: PHP en consola
 * usa UTC). Sin subida de instaladores.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-actualizacion-pos.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { existsSync, readFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ActualizacionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/actualizacion-pos-web.repositorio.js');
const { ActualizacionPosWebService } =
  await import('../../libs/domain/src/pos/actualizacion-pos-web.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_actpos_php';
const COPIA_ERP = 'mercaboy_prueba_actpos_erp';
const AVISO = join(tmpdir(), `aviso-actpos-${process.pid}.json`);
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `actpos-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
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

const pool = (database: string) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos (iguales en las dos)
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

interface Op {
  nombre: string;
  accion: 'update' | 'notificar';
  datos?: { version: string; build: string; changelog: string; forzar: boolean };
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: 'notificar sin versión guardada', accion: 'notificar' },
  {
    nombre: 'publicar 2.4.0 forzada',
    accion: 'update',
    datos: {
      version: '2.4.0',
      build: '240',
      changelog: 'Mejoras en el cierre de caja',
      forzar: true,
    },
  },
  { nombre: 'notificar', accion: 'notificar' },
  {
    nombre: 'publicar 2.4.1 sin forzar y sin cambios',
    accion: 'update',
    datos: { version: '2.4.1', build: '241', changelog: '', forzar: false },
  },
  {
    nombre: 'sin versión',
    accion: 'update',
    datos: { version: '', build: '242', changelog: 'x', forzar: false },
  },
  {
    nombre: 'build no numérico',
    accion: 'update',
    datos: { version: '2.5', build: 'abc', changelog: 'x', forzar: false },
  },
  { nombre: 'notificar la 2.4.1', accion: 'notificar' },
];

const php = async (o: Op) => {
  rmSync(AVISO, { force: true });
  const post: Record<string, string> = {};
  if (o.datos) {
    post.POS_UPDATE_VERSION = o.datos.version;
    post.POS_UPDATE_BUILD = o.datos.build;
    post.POS_UPDATE_CHANGELOG = o.datos.changelog;
    post.POS_UPDATE_FORZAR = o.datos.forzar ? '1' : '0';
  }
  const r = spawnSync('php83', ['sql/diagnostico/php/actualizacion-pos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, AVISO, OPERACION: JSON.stringify({ action: o.accion, post }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    icono: string;
    msg: string;
  };
  const aviso = existsSync(AVISO) ? (JSON.parse(readFileSync(AVISO, 'utf8')) as unknown) : null;
  return { resultado: s.icono === 'error' ? `rechazada: ${s.msg}` : 'aceptada', aviso };
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
let avisoErp: unknown = null;
const servicio = new ActualizacionPosWebService(
  new ActualizacionPosWebRepositorio(dbErp),
  new ConfiguracionPosWebRepositorio(),
  new ConstantesService(new ConstantesRepositorio(dbErp), {
    dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
  } as never),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  {
    avisar: async (f: () => Promise<{ evento: string; datos: Record<string, unknown> }>) => {
      const a = await f();
      const { idusuario: _i, ...datos } = a.datos;
      avisoErp = { evento: a.evento, datos };
    },
    receptor: async () => ({ configurada: true, usuario: { id: 1 } }),
  } as never,
  { urlBaseActualizacionPos: 'https://ejemplo' } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (o: Op) => {
  avisoErp = null;
  try {
    if (o.accion === 'update') await servicio.guardar(admin, o.datos);
    else await servicio.notificar(admin);
    // avisar() es asíncrono en el servicio real: se espera un ciclo.
    await new Promise((r) => setTimeout(r, 50));
    return { resultado: 'aceptada', aviso: avisoErp };
  } catch (e) {
    return {
      resultado: `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`,
      aviso: avisoErp,
    };
  }
};

const estado = async (db: ReturnType<typeof pool>) => ({
  constantes: await q(
    db,
    "SELECT name, value, type, note, entity FROM llx_const WHERE name LIKE 'POS_UPDATE%' ORDER BY name",
  ),
  historial: (
    await q(db, 'SELECT * FROM llx_integrospos_actualizaciones_historial ORDER BY rowid')
  ).map(({ date_creation: _a, tms: _b, date_notificacion: n, ...r }) => ({
    ...r,
    notificada: n !== null,
  })),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({
    ...f,
    cambios: JSON.parse(
      String(f.cambios).replace(/notificada \d\d\/\d\d\/\d{4} \d\d:\d\d [AP]M/g, 'notificada X'),
    ) as unknown,
  })),
});

let diferencias = 0;
for (const o of OPS) {
  const p = await php(o);
  const e = await erp(o);
  const sp = { ...(await estado(dbPhp)), aviso: p.aviso };
  const se = { ...(await estado(dbErpPool)), aviso: e.aviso };
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.resultado.split(':')[0] === e.resultado.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    console.log(`    PHP ${p.resultado}\n    ERP ${e.resultado}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  };
  if (igual) console.log(`  igual      ${o.nombre}: ${e.resultado}`);
  else if (o.esperada) {
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p.resultado} · ERP ${e.resultado} [${distintos.join(', ')}] — ${o.esperada}`,
    );
    if (env.DETALLE) detalle();
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}`);
    detalle();
  }
  await dbErpPool.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
  await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
}
await dbPhp.end();
await dbErpPool.end();
rmSync(AVISO, { force: true });
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
