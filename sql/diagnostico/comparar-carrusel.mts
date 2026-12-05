/**
 * Comparador del Carrusel del Price Checker: integros (php/carrusel-copia.php, el bloque AJAX real de
 * carruselPos.php, una acción por proceso, con su carpeta de imágenes de prueba) contra erp-node
 * (CarruselPosWebService, con la suya), cada uno en su COPIA de mercaboy. Compara la tabla
 * llx_pos_img_cp, los archivos de la carpeta, el aviso y las filas nuevas de la auditoría. La subida
 * no se compara (integros escala con GD y erp-node con sharp: los bytes difieren): la cubre la prueba
 * unitaria.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-carrusel.mts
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
const { CarruselPosWebRepositorio } =
  await import('../../libs/domain/src/pos/carrusel-pos-web.repositorio.js');
const { CarruselPosWebService } =
  await import('../../libs/domain/src/pos/carrusel-pos-web.service.js');
const { mkdirSync, readdirSync, writeFileSync } = await import('node:fs');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_carrusel_php';
const COPIA_ERP = 'mercaboy_prueba_carrusel_erp';
const AVISO = join(tmpdir(), `aviso-carrusel-${process.pid}.json`);
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `carrusel-${process.pid}.sql`);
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
const CARPETA_PHP = join(tmpdir(), 'carrusel-prueba-php');
const CARPETA_ERP = join(tmpdir(), 'carrusel-prueba-erp');
for (const c of [CARPETA_PHP, CARPETA_ERP]) {
  rmSync(c, { recursive: true, force: true });
  mkdirSync(c, { recursive: true });
  for (const f of ['a.webp', 'b.webp', 'suelta.webp']) writeFileSync(join(c, f), `imagen ${f}`);
}
for (const db of [dbPhp, dbErpPool]) {
  await db.query('DELETE FROM llx_pos_img_cp');
  await db.query(
    `INSERT INTO llx_pos_img_cp (rowid, filename, label, date_start, date_end, active, fk_user_creat) VALUES
       (901, 'a.webp', 'Promo A', '2026-12-01', '2026-12-31', 1, 1),
       (902, 'b.webp', '', '2026-11-01', '2026-11-30', 1, 1)`,
  );
}
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

interface Op {
  nombre: string;
  accion: 'save_dates' | 'delete';
  post: Record<string, string>;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'cambiar etiqueta y vigencia',
    accion: 'save_dates',
    post: { rowid: '901', label: 'Navidad', date_start: '2026-12-05', date_end: '2027-01-06' },
  },
  {
    nombre: 'fecha inválida',
    accion: 'save_dates',
    post: { rowid: '901', label: 'x', date_start: '05/12/2026', date_end: '2027-01-06' },
  },
  {
    nombre: 'fin antes del inicio',
    accion: 'save_dates',
    post: { rowid: '901', label: 'x', date_start: '2026-12-10', date_end: '2026-12-01' },
  },
  {
    nombre: 'registrar la imagen huérfana',
    accion: 'save_dates',
    esperada:
      'integros valida !$rowid antes de la rama de huérfanas y nunca la registra; erp-node sí',
    post: {
      rowid: '0',
      filename: 'suelta.webp',
      label: 'Suelta',
      date_start: '2026-12-01',
      date_end: '2026-12-15',
    },
  },
  {
    nombre: 'fechas de una imagen que no existe',
    accion: 'save_dates',
    post: { rowid: '999', label: 'x', date_start: '2026-12-01', date_end: '2026-12-02' },
    esperada: 'integros responde success; erp-node 404',
  },
  { nombre: 'eliminar b.webp', accion: 'delete', post: { filename: 'b.webp' } },
  {
    nombre: 'eliminar una imagen que no existe',
    accion: 'delete',
    post: { filename: 'no-existe.webp' },
    esperada: 'integros responde success; erp-node 404',
  },
];

const php = (o: Op) => {
  rmSync(AVISO, { force: true });
  const r = spawnSync('php83', ['sql/diagnostico/php/carrusel-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      AVISO,
      CARPETA: CARPETA_PHP,
      OPERACION: JSON.stringify({ action: o.accion, post: o.post }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    success: boolean;
    error?: string;
  };
  const aviso = existsSync(AVISO) ? (JSON.parse(readFileSync(AVISO, 'utf8')) as unknown) : null;
  return { resultado: s.success ? 'aceptada' : `rechazada: ${s.error}`, aviso };
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
let avisoErp: unknown = null;
const servicio = new CarruselPosWebService(
  new CarruselPosWebRepositorio(dbErp),
  { carpeta: () => CARPETA_ERP } as never,
  new ConfiguracionPosWebRepositorio(),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  {
    avisar: (a: { evento: string; datos: unknown }) => {
      avisoErp = { evento: a.evento, datos: a.datos };
    },
  } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (o: Op) => {
  avisoErp = null;
  try {
    const cuerpo = { label: o.post.label, desde: o.post.date_start, hasta: o.post.date_end };
    if (o.accion === 'delete') await servicio.eliminar(admin, o.post.filename);
    else if (o.post.rowid !== '0')
      await servicio.guardarFechas(admin, Number(o.post.rowid), null, cuerpo);
    else await servicio.guardarFechas(admin, null, o.post.filename, cuerpo);
    return { resultado: 'aceptada', aviso: avisoErp };
  } catch (e) {
    return {
      resultado: `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`,
      aviso: avisoErp,
    };
  }
};

const estado = async (db: ReturnType<typeof pool>, carpeta: string) => ({
  tabla: (
    await q(
      db,
      "SELECT rowid, filename, label, DATE_FORMAT(date_start, '%Y-%m-%d') AS desde, DATE_FORMAT(date_end, '%Y-%m-%d') AS hasta, active, fk_user_creat FROM llx_pos_img_cp ORDER BY rowid",
    )
  ).map(
    // La huérfana registrada toma un rowid nuevo en cada copia
    (r) => ({ ...r, rowid: Number(r.rowid) > 902 ? 'nueva' : r.rowid }),
  ),
  archivos: readdirSync(carpeta).sort(),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({
    ...f,
    cambios: JSON.parse(
      String(f.cambios).replace(/carrusel_9\d\d\b|imagen #9\d\d\b/g, (m) =>
        Number(m.slice(-3)) > 902 ? m.slice(0, -3) + 'N' : m,
      ),
    ) as unknown,
  })),
});

let diferencias = 0;
for (const o of OPS) {
  const p = php(o);
  const e = await erp(o);
  const sp = { ...(await estado(dbPhp, CARPETA_PHP)), aviso: p.aviso };
  const se = { ...(await estado(dbErpPool, CARPETA_ERP)), aviso: e.aviso };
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
    // Se igualan las copias: la tabla como la dejó integros.
    await dbErpPool.query('DELETE FROM llx_pos_img_cp');
    for (const f of await q(dbPhp, 'SELECT * FROM llx_pos_img_cp')) {
      await dbErpPool.query('INSERT INTO llx_pos_img_cp SET ?', [f]);
    }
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
for (const c of [CARPETA_PHP, CARPETA_ERP]) rmSync(c, { recursive: true, force: true });
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
