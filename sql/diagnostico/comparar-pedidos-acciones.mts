/**
 * Comparador de los cambios de estado de los pedidos de venta (Pedidos PD2): integros
 * (php/pedidos-acciones-copia.php, las llamadas de custom/integros/src/commande/card.php con la
 * foto de auditoría de su hook) contra erp-node (PedidosEdicionService, con los permisos de
 * producción más sql/2026-12-10_pedidos-acciones.sql). Dolibarr crea los pedidos de partida
 * (php/pedidos-copia.php) en una copia del banco de capturas; esa copia se clona para erp-node, y
 * cada acción corre en las dos. Compara la respuesta, el pedido, sus líneas, vínculos, contactos y
 * extras, el tercero, los eventos de la agenda y la auditoría de integros. Las diferencias que son
 * correcciones se marcan ESPERADA. Al terminar borra las copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-pedidos-acciones.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { mkdirSync, rmSync } = await import('node:fs');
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
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { PedidoDesdePresupuestoRepositorio } =
  await import('../../libs/domain/src/pedidos/pedido-desde-presupuesto.repositorio.js');
const { PedidosEdicionRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-edicion.repositorio.js');
const { PedidosEdicionService } =
  await import('../../libs/domain/src/pedidos/pedidos-edicion.service.js');
const { PedidosWebRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-web.repositorio.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const ORIGEN = 'mercaboy_prueba_capturas';
const COPIA_PHP = 'mercaboy_prueba_pedacc_php';
const COPIA_ERP = 'mercaboy_prueba_pedacc_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-pedacc-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-pedacc-erp');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
for (const d of [DOCS_PHP, DOCS_ERP]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
let limitado: { usuario: string; clave: string } | null = null;
// Las copias ocupan espacio en el disco: se borran siempre al salir.
process.on('exit', () => {
  for (const copia of [COPIA_PHP, COPIA_ERP]) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
      env: mysqlEnv,
    });
  }
  if (limitado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  for (const d of [DOCS_PHP, DOCS_ERP]) rmSync(d, { recursive: true, force: true });
});

const clonar = (origen: string, destino: string) => {
  const volcado = join(tmpdir(), `pedacc-${process.pid}.sql`);
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${origen} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${destino}; CREATE DATABASE ${destino} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${destino} < ${volcado}`], {
    env: mysqlEnv,
  });
  rmSync(volcado);
};

// ---------------------------------------------------------------- pedidos de partida (Dolibarr)
clonar(ORIGEN, COPIA_PHP);
const semilla = spawnSync(
  'php83',
  ['-d', 'error_reporting=0', 'sql/diagnostico/php/pedidos-copia.php'],
  {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1 }),
    },
    encoding: 'utf8',
  },
);
if (semilla.status !== 0) {
  console.error('El PHP de partida falló:', semilla.stderr || semilla.stdout);
  process.exit(1);
}
const partida = JSON.parse(semilla.stdout.slice(semilla.stdout.indexOf('{'))) as {
  cliente: number;
  pedidos: Record<string, { id: number; ref: string }>;
};
const P = Object.fromEntries(Object.entries(partida.pedidos).map(([k, v]) => [k, v.id]));
const cliente = partida.cliente;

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
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// Un contacto del cliente en el pedido anulado (la foto y el borrado lo cubren) y el cliente como
// prospecto (validar lo deja prospecto/cliente).
{
  const db = pool(COPIA_PHP);
  await q(
    db,
    `INSERT INTO llx_socpeople (datec, fk_soc, entity, lastname, firstname, statut, fk_user_creat)
     VALUES (NOW(), ?, 1, 'Gómez', 'Ana', 1, 1)`,
    [cliente],
  );
  const contacto = Number(
    (await q(db, 'SELECT MAX(rowid) AS id FROM llx_socpeople WHERE fk_soc = ?', [cliente]))[0]!.id,
  );
  await q(
    db,
    `INSERT INTO llx_element_contact (datecreate, statut, element_id, fk_c_type_contact, fk_socpeople)
     SELECT NOW(), 4, ?, rowid, ? FROM llx_c_type_contact
     WHERE element = 'commande' AND source = 'external' AND code = 'CUSTOMER'`,
    [P.anulado, contacto],
  );
  await q(db, 'UPDATE llx_societe SET client = 2 WHERE rowid = ?', [cliente]);
  await db.end();
}
clonar(COPIA_PHP, COPIA_ERP);

const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, ['sql/2026-12-10_pedidos-acciones.sql']);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const servicio = new PedidosEdicionService(
  new PedidosEdicionRepositorio(),
  new PedidoDesdePresupuestoRepositorio(),
  new PedidosWebRepositorio(dbErp),
  transacciones,
  constantes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

type Accion =
  'validar' | 'borrador' | 'cerrar' | 'anular' | 'reabrir' | 'facturado' | 'nofacturado' | 'borrar';
interface Op {
  nombre: string;
  pedido: string;
  op: Accion;
  esperada?: string;
}
const OPS: Op[] = [
  { nombre: 'validar el borrador', pedido: 'borrador', op: 'validar' },
  { nombre: 'volver a borrador', pedido: 'borrador', op: 'borrador' },
  { nombre: 'validar de nuevo (conserva la ref)', pedido: 'borrador', op: 'validar' },
  { nombre: 'volver a borrador con factura', pedido: 'facturado', op: 'borrador' },
  { nombre: 'clasificar entregado', pedido: 'borrador', op: 'cerrar' },
  { nombre: 'reabrir el entregado', pedido: 'borrador', op: 'reabrir' },
  { nombre: 'anular', pedido: 'borrador', op: 'anular' },
  { nombre: 'reabrir el anulado', pedido: 'borrador', op: 'reabrir' },
  { nombre: 'clasificar facturado', pedido: 'borrador', op: 'facturado' },
  { nombre: 'clasificar no facturado', pedido: 'borrador', op: 'nofacturado' },
  {
    nombre: 'no facturado un pedido en borrador',
    pedido: 'facturado',
    op: 'nofacturado',
    esperada:
      'Dolibarr responde éxito sin cambiar nada (UPDATE … AND fk_statut > 0); erp-node avisa que en borrador no se clasifica',
  },
  { nombre: 'entregar el validado con notas', pedido: 'validado', op: 'cerrar' },
  { nombre: 'eliminar el anulado (con contacto)', pedido: 'anulado', op: 'borrar' },
  { nombre: 'eliminar el que salió de un presupuesto', pedido: 'presupuesto', op: 'borrar' },
  {
    nombre: 'eliminar el que tiene factura',
    pedido: 'facturado',
    op: 'borrar',
    esperada: 'Corrige integros: no elimina un pedido con facturas vinculadas (borraba el vínculo)',
  },
];

const php = (o: Op) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/pedidos-acciones-copia.php',
    ],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        DOCUMENTOS: DOCS_PHP,
        ENTRADA: JSON.stringify({ op: o.op, usuario: 1, id: P[o.pedido] }),
      },
      encoding: 'utf8',
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr}`);
  const s = JSON.parse(r.stdout.slice(r.stdout.lastIndexOf('{"ok"'))) as {
    ok: boolean;
    error?: string;
  };
  return s.ok ? 'aceptada' : 'rechazada';
};
const erp = async (o: Op) => {
  const id = P[o.pedido]!;
  try {
    if (o.op === 'validar') await servicio.validar(admin, id, todo);
    else if (o.op === 'borrador') await servicio.aBorrador(admin, id, todo);
    else if (o.op === 'cerrar') await servicio.cerrar(admin, id, todo);
    else if (o.op === 'anular') await servicio.anular(admin, id, todo);
    else if (o.op === 'reabrir') await servicio.reabrir(admin, id, todo);
    else if (o.op === 'facturado') await servicio.clasificarFacturado(admin, id, true, todo);
    else if (o.op === 'nofacturado') await servicio.clasificarFacturado(admin, id, false, todo);
    else await servicio.borrar(admin, id, todo);
    return 'aceptada';
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (!r) throw e;
    errores.push(`${o.nombre}: ${r.error}`);
    return 'rechazada';
  }
};
const errores: string[] = [];

const sinReloj = (f: Record<string, unknown>) => {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (['tms', 'date_creation', 'date_valid', 'date_cloture'].includes(k))
      r[k] = v === null ? null : 'fecha';
    else r[k] = v;
  }
  return r;
};
const ultimo = async (db: ReturnType<typeof pool>) => ({
  evento: Number((await q(db, 'SELECT COALESCE(MAX(id), 0) AS m FROM llx_actioncomm'))[0]!.m),
  auditoria: Number(
    (await q(db, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
  ),
});
const estado = async (
  db: ReturnType<typeof pool>,
  id: number,
  desde: { evento: number; auditoria: number },
) => {
  const rel = (v: unknown) => (v === null ? null : `+${Number(v) - desde.evento}`);
  return {
    pedido: (await q(db, 'SELECT * FROM llx_commande WHERE rowid = ?', [id])).map(sinReloj),
    extras: await q(db, 'SELECT * FROM llx_commande_extrafields WHERE fk_object = ?', [id]),
    lineas: (
      await q(db, 'SELECT * FROM llx_commandedet WHERE fk_commande = ? ORDER BY rang', [id])
    ).map(({ tms: _t, ...resto }) => resto),
    vinculos: (
      await q(
        db,
        `SELECT * FROM llx_element_element
         WHERE (sourcetype = 'commande' AND fk_source = ?) OR (targettype = 'commande' AND fk_target = ?)`,
        [id, id],
      )
    ).map(({ rowid: _r, ...resto }) => resto),
    contactos: (
      await q(db, 'SELECT * FROM llx_element_contact WHERE element_id = ? ORDER BY rowid', [id])
    ).map(({ rowid: _r, datecreate: _d, ...resto }) => resto),
    cliente: await q(db, 'SELECT client FROM llx_societe WHERE rowid = ?', [cliente]),
    eventos: (
      await q(
        db,
        `SELECT id, ref, code, fk_action, label, note, fk_soc, fk_user_author, fk_user_action,
                elementtype, fk_element, percent, fk_contact
         FROM llx_actioncomm WHERE id > ? ORDER BY id`,
        [desde.evento],
      )
    ).map((e) => ({ ...e, id: rel(e.id), ref: rel(e.ref) })),
    recursos: (
      await q(
        db,
        `SELECT fk_actioncomm, element_type, fk_element, answer_status, mandatory, transparency
         FROM llx_actioncomm_resources WHERE fk_actioncomm > ? ORDER BY fk_actioncomm, element_type`,
        [desde.evento],
      )
    ).map((r) => ({ ...r, fk_actioncomm: rel(r.fk_actioncomm) })),
    auditoria: (
      await q(
        db,
        `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
         FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
        [desde.auditoria],
      )
    ).map((a) => ({ ...a, fk_actioncomm: rel(a.fk_actioncomm) })),
  };
};

let diferencias = 0;
let iguales = 0;
for (const o of OPS) {
  const id = P[o.pedido]!;
  const [dp, de] = [await ultimo(dbPhp), await ultimo(dbErpPool)];
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, id, dp);
  const se = await estado(dbErpPool, id, de);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (p === e && distintos.length === 0) {
    iguales++;
    console.log(`  igual      ${o.nombre}: ${e}`);
    continue;
  }
  if (o.esperada) console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} — ${o.esperada}`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
  }
  for (const k of distintos)
    console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
}
console.log(`\nRechazos de erp-node:\n  ${errores.join('\n  ')}`);
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
console.log(
  `\n${iguales} iguales, ${diferencias} diferencias, ${OPS.length - iguales - diferencias} esperadas.`,
);
process.exit(diferencias === 0 ? 0 : 1);
