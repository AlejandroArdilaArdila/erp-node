/**
 * Comparador de Domicilios: integros (php/domicilios-copia.php, el bloque AJAX real de domicilios.php,
 * una acción por proceso) contra erp-node (DomiciliosPosWebService), cada uno en su COPIA de mercaboy
 * con la misma secuencia. Compara la tabla, el aviso a las cajas (tipo y mensaje) y las filas nuevas
 * de la auditoría global. Las correcciones se marcan ESPERADA y después se igualan las copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-domicilios.mts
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
const { ComisionesMetodoWebRepositorio } =
  await import('../../libs/domain/src/pos/comisiones-metodo-web.repositorio.js');
const { DomiciliosPosWebRepositorio } =
  await import('../../libs/domain/src/pos/domicilios-pos-web.repositorio.js');
const { DomiciliosPosWebService } =
  await import('../../libs/domain/src/pos/domicilios-pos-web.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_domicilios_php';
const COPIA_ERP = 'mercaboy_prueba_domicilios_erp';
const AVISO = join(tmpdir(), `aviso-domicilios-${process.pid}.json`);
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `domicilios-${process.pid}.sql`);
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
// mercaboy no tiene servicios a la venta: uno para los domicilios en las dos copias.
const ID_SERVICIO = 900001;
for (const db of [dbPhp, dbErpPool]) {
  await db.query(
    `INSERT INTO llx_product (rowid, ref, label, entity, fk_product_type, tosell, tobuy, price, price_ttc, tva_tx, datec)
     VALUES (?, 'DOMI', 'Domicilio', 1, 1, 1, 0, 5000, 5000, 0, NOW())`,
    [ID_SERVICIO],
  );
}
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

interface Op {
  nombre: string;
  accion: 'add' | 'update' | 'delete';
  /** Tipo a buscar por nombre (o un id fijo). */
  id?: string | number;
  datos?: { tipo: string; descripcion?: string; fk_product?: number };
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'agregar Express con servicio',
    accion: 'add',
    datos: { tipo: 'Express', descripcion: 'Menos de 1 hora', fk_product: ID_SERVICIO },
  },
  { nombre: 'tipo vacío', accion: 'add', datos: { tipo: '' } },
  {
    nombre: 'tipo de solo espacios',
    accion: 'add',
    datos: { tipo: '   ' },
  },
  {
    nombre: 'editar: nombre, sin descripción ni servicio',
    accion: 'update',
    id: 'Express',
    datos: { tipo: 'Express 1h', descripcion: '', fk_product: 0 },
  },
  { nombre: 'agregar Normal sin servicio', accion: 'add', datos: { tipo: 'Normal' } },
  {
    nombre: 'servicio que no existe',
    accion: 'add',
    datos: { tipo: 'Raro', fk_product: 999999 },
    esperada: 'integros lo guarda; erp-node valida el servicio',
  },
  { nombre: 'eliminar Normal', accion: 'delete', id: 'Normal' },
  {
    nombre: 'editar uno que no existe',
    accion: 'update',
    id: 999999,
    datos: { tipo: 'X' },
    esperada: 'integros responde "actualizado" y avisa; erp-node 404',
  },
  {
    nombre: 'eliminar uno que no existe',
    accion: 'delete',
    id: 999999,
    esperada: 'integros responde "eliminado" y avisa; erp-node 404',
  },
];

const idDe = async (db: ReturnType<typeof pool>, id: Op['id']) =>
  typeof id === 'string'
    ? Number(
        (await q(db, 'SELECT rowid FROM llx_pos_tipo_domicilio WHERE tipo = ?', [id]))[0]?.rowid ??
          0,
      )
    : (id ?? 0);

const php = async (o: Op) => {
  rmSync(AVISO, { force: true });
  const post: Record<string, string> = { rowid: String(await idDe(dbPhp, o.id)) };
  if (o.datos) {
    post.tipo = o.datos.tipo;
    post.descripcion = o.datos.descripcion ?? '';
    post.fk_product = String(o.datos.fk_product ?? 0);
  }
  const r = spawnSync('php83', ['sql/diagnostico/php/domicilios-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, AVISO, OPERACION: JSON.stringify({ action: o.accion, post }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    msg: string;
  };
  const aviso = existsSync(AVISO) ? (JSON.parse(readFileSync(AVISO, 'utf8')) as unknown) : null;
  return { resultado: s.ok ? 'aceptada' : `rechazada: ${s.msg}`, aviso };
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
let avisoErp: unknown = null;
const servicio = new DomiciliosPosWebService(
  new DomiciliosPosWebRepositorio(dbErp),
  new ComisionesMetodoWebRepositorio(dbErp),
  new ConfiguracionPosWebRepositorio(),
  { tiposDomicilioPos: async () => [] } as never,
  new TransaccionesLegado(dbErp, dbErpPool as never),
  {
    avisar: (a: { tipo: string; datos: { mensaje: string } }) => {
      avisoErp = { tipo: a.tipo, mensaje: a.datos.mensaje };
    },
  } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (o: Op) => {
  avisoErp = null;
  try {
    const id = await idDe(dbErpPool, o.id);
    const cuerpo = o.datos
      ? {
          tipo: o.datos.tipo,
          descripcion: o.datos.descripcion ?? '',
          fkProduct: o.datos.fk_product ?? 0,
        }
      : undefined;
    if (o.accion === 'add') await servicio.guardar(admin, null, cuerpo);
    else if (o.accion === 'update') await servicio.guardar(admin, id, cuerpo);
    else await servicio.eliminar(admin, id);
    return { resultado: 'aceptada', aviso: avisoErp };
  } catch (e) {
    return {
      resultado: `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`,
      aviso: avisoErp,
    };
  }
};

const estado = async (db: ReturnType<typeof pool>) => ({
  tabla: await q(db, 'SELECT * FROM llx_pos_tipo_domicilio ORDER BY rowid'),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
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
    await dbErpPool.query('DELETE FROM llx_pos_tipo_domicilio');
    for (const f of await q(dbPhp, 'SELECT * FROM llx_pos_tipo_domicilio')) {
      await dbErpPool.query('INSERT INTO llx_pos_tipo_domicilio SET ?', [f]);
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
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
