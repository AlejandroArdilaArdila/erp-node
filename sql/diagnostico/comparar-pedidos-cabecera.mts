/**
 * Comparador de crear el pedido y cambiar su cabecera (Pedidos PD4a): integros
 * (php/pedidos-edicion-copia.php, las llamadas de custom/integros/src/commande/card.php con la
 * foto de auditoría de su hook) contra erp-node (PedidosCabeceraService, con los permisos de
 * producción). Dolibarr crea los pedidos de partida (php/pedidos-copia.php) en una copia del banco
 * de capturas; esa copia se clona para erp-node, y cada operación corre en las dos. Compara la
 * respuesta, el pedido, sus extras y contactos, los eventos de la agenda y la auditoría de
 * integros. Las diferencias que son correcciones se marcan ESPERADA. Al terminar borra las copias.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-pedidos-cabecera.mts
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
const { PedidosCabeceraRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-cabecera.repositorio.js');
const { PedidosCabeceraService } =
  await import('../../libs/domain/src/pedidos/pedidos-cabecera.service.js');
const { PedidosWebRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-web.repositorio.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const ORIGEN = 'mercaboy_prueba_capturas';
const COPIA_PHP = 'mercaboy_prueba_pedcab_php';
const COPIA_ERP = 'mercaboy_prueba_pedcab_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-pedcab-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-pedcab-erp');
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
  const volcado = join(tmpdir(), `pedcab-${process.pid}.sql`);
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

// Dos contactos del cliente y uno de otro tercero (el formulario solo ofrece los del cliente).
const contactos: number[] = [];
{
  const db = pool(COPIA_PHP);
  for (const [soc, nombre] of [
    [cliente, 'Ana'],
    [cliente, 'Luis'],
  ] as const) {
    await q(
      db,
      `INSERT INTO llx_socpeople (datec, fk_soc, entity, lastname, firstname, statut, fk_user_creat)
       VALUES (NOW(), ?, 1, 'Gómez', ?, 1, 1)`,
      [soc, nombre],
    );
    contactos.push(Number((await q(db, 'SELECT MAX(rowid) AS id FROM llx_socpeople'))[0]!.id));
  }
  const otro = Number(
    (
      await q(
        db,
        'SELECT MIN(rowid) AS id FROM llx_societe WHERE rowid <> ? AND client IN (1, 3) AND status = 1',
        [cliente],
      )
    )[0]!.id,
  );
  await q(
    db,
    `INSERT INTO llx_socpeople (datec, fk_soc, entity, lastname, firstname, statut, fk_user_creat)
     VALUES (NOW(), ?, 1, 'Ajeno', 'Pedro', 1, 1)`,
    [otro],
  );
  contactos.push(Number((await q(db, 'SELECT MAX(rowid) AS id FROM llx_socpeople'))[0]!.id));
  await db.end();
}
clonar(COPIA_PHP, COPIA_ERP);

const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, []);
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
const edicion = new PedidosEdicionService(
  new PedidosEdicionRepositorio(),
  new PedidoDesdePresupuestoRepositorio(),
  new PedidosWebRepositorio(dbErp),
  transacciones,
  constantes,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  reloj,
);
const servicio = new PedidosCabeceraService(
  new PedidosCabeceraRepositorio(dbErp),
  new PedidoDesdePresupuestoRepositorio(),
  edicion,
  transacciones,
  constantes,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const [contactoA, contactoB, contactoAjeno] = contactos as [number, number, number];

type Datos = Record<string, unknown>;
interface Op {
  nombre: string;
  /** 'crear' o el cambio de cabecera (op del puente PHP). */
  op: string;
  /** Pedido de partida, o 'nuevo' (el último creado). */
  pedido?: string;
  datos: Datos;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'crear con todo',
    op: 'crear',
    datos: {
      cliente,
      fecha: '2026-12-09',
      refCliente: 'OC-77',
      contacto: contactoB,
      entrega: '2026-12-15 10:30',
      disponibilidad: 2,
      origen: 1,
      condicionPago: 1,
      modoPago: 4,
      notaPublica: 'Entregar en portería',
      notaPrivada: 'Cliente nuevo',
      extras: { tipo: '2' },
    },
  },
  { nombre: 'cambiar la fecha', op: 'fecha', pedido: 'nuevo', datos: { fecha: '2026-12-01' } },
  {
    nombre: 'entrega sin hora',
    op: 'entrega',
    pedido: 'nuevo',
    datos: { entrega: '2026-12-20' },
  },
  { nombre: 'quitar la entrega', op: 'entrega', pedido: 'nuevo', datos: { entrega: '' } },
  {
    nombre: 'quitar el tiempo de entrega',
    op: 'disponibilidad',
    pedido: 'nuevo',
    datos: { disponibilidad: 0 },
  },
  { nombre: 'cambiar el origen', op: 'origen', pedido: 'nuevo', datos: { origen: 3 } },
  {
    nombre: 'cambiar la condición',
    op: 'condicion',
    pedido: 'nuevo',
    datos: { condicionPago: 2 },
  },
  { nombre: 'quitar el modo de pago', op: 'modo', pedido: 'nuevo', datos: { modoPago: 0 } },
  {
    nombre: 'cambiar la ref. del cliente',
    op: 'refcliente',
    pedido: 'nuevo',
    datos: { refCliente: 'OC-78' },
  },
  {
    nombre: 'quitar la ref. del cliente',
    op: 'refcliente',
    pedido: 'nuevo',
    datos: { refCliente: '' },
  },
  {
    nombre: 'notas',
    op: 'notas',
    pedido: 'nuevo',
    datos: { notaPublica: 'Nueva nota', notaPrivada: '' },
  },
  { nombre: 'crear con lo mínimo', op: 'crear', datos: { cliente, fecha: '2026-12-10' } },
  {
    nombre: 'crear con el tipo vacío',
    op: 'crear',
    datos: { cliente, fecha: '2026-12-10', contacto: contactoA, extras: { tipo: '' } },
  },
  {
    nombre: 'fecha de un pedido validado',
    op: 'fecha',
    pedido: 'validado',
    datos: { fecha: '2026-11-30' },
    esperada:
      'Dolibarr responde éxito sin cambiar nada (set_date: … AND fk_statut = 0); erp-node avisa que la fecha solo se cambia en borrador',
  },
  {
    nombre: 'condición de un pedido validado',
    op: 'condicion',
    pedido: 'validado',
    datos: { condicionPago: 2 },
  },
  { nombre: 'modo de un pedido validado', op: 'modo', pedido: 'validado', datos: { modoPago: 4 } },
  {
    nombre: 'tiempo de entrega de un pedido validado',
    op: 'disponibilidad',
    pedido: 'validado',
    datos: { disponibilidad: 1 },
  },
  {
    nombre: 'notas de un pedido validado',
    op: 'notas',
    pedido: 'validado',
    datos: { notaPrivada: 'Revisar' },
  },
  {
    nombre: 'entrega de un pedido validado',
    op: 'entrega',
    pedido: 'validado',
    datos: { entrega: '2026-12-24 08:00' },
  },
  {
    nombre: 'entrega igual (sin cambio)',
    op: 'entrega',
    pedido: 'validado',
    datos: { entrega: '2026-12-24 08:00' },
  },
  {
    nombre: 'condición de un pedido anulado',
    op: 'condicion',
    pedido: 'anulado',
    datos: { condicionPago: 2 },
  },
  {
    nombre: 'ref. del cliente de un pedido anulado',
    op: 'refcliente',
    pedido: 'anulado',
    datos: { refCliente: 'ANULADO-1' },
  },
  {
    nombre: 'crear con el contacto de otro tercero',
    op: 'crear',
    datos: { cliente, fecha: '2026-12-10', contacto: contactoAjeno },
    esperada: 'Corrige integros: el contacto debe ser del cliente (la ficha guardaba cualquiera)',
  },
  {
    nombre: 'crear con un tiempo de entrega que no existe',
    op: 'crear',
    datos: { cliente, fecha: '2026-12-10', disponibilidad: 999 },
    esperada: 'Corrige integros: cada opción debe existir y estar activa',
  },
];

const php = (o: Op, id: number | undefined) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/pedidos-edicion-copia.php',
    ],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        DOCUMENTOS: DOCS_PHP,
        ENTRADA: JSON.stringify({ op: o.op, usuario: 1, id, ...o.datos }),
      },
      encoding: 'utf8',
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr}`);
  const s = JSON.parse(r.stdout.slice(r.stdout.lastIndexOf('{"ok"'))) as {
    ok: boolean;
    id?: number;
  };
  return { resultado: s.ok ? 'aceptada' : 'rechazada', id: s.id };
};
/** Los datos del puente en el formato de erp-node (vacío = quitar). */
const aErp = (o: Op): Datos => {
  const d = o.datos;
  const vacioNulo = (v: unknown) => (v === '' || v === 0 ? null : v);
  if (o.op === 'crear') {
    const { cliente: c, contacto, ...resto } = d;
    return { ...resto, idCliente: c, ...(contacto ? { idContacto: contacto } : {}) };
  }
  return Object.fromEntries(Object.entries(d).map(([k, v]) => [k, vacioNulo(v)]));
};
const erp = async (o: Op, id: number | undefined) => {
  try {
    if (o.op === 'crear') {
      const r = await servicio.crear(admin, aErp(o), todo);
      return { resultado: 'aceptada', id: r.id };
    }
    await servicio.editarCabecera(admin, id!, aErp(o), todo);
    return { resultado: 'aceptada', id };
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (!r) throw e;
    errores.push(`${o.nombre}: ${r.error}`);
    return { resultado: 'rechazada', id: undefined };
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
  id: number | undefined,
  desde: { evento: number; auditoria: number },
) => {
  // Ids relativos por orden de creación (los huecos del autoincremento no cuentan).
  const ids = (
    await q(db, 'SELECT id FROM llx_actioncomm WHERE id > ? ORDER BY id', [desde.evento])
  ).map((f) => Number(f.id));
  const rel = (v: unknown) =>
    v === null ? null : Number(v) > desde.evento ? `+${ids.indexOf(Number(v)) + 1}` : 'anterior';
  return {
    pedido: (await q(db, 'SELECT * FROM llx_commande WHERE rowid = ?', [id ?? 0])).map(sinReloj),
    extras: (
      await q(db, 'SELECT * FROM llx_commande_extrafields WHERE fk_object = ?', [id ?? 0])
    ).map(({ rowid: _r, tms: _t, ...resto }) => resto),
    contactos: (
      await q(db, 'SELECT * FROM llx_element_contact WHERE element_id = ? ORDER BY rowid', [
        id ?? 0,
      ])
    ).map(({ rowid: _r, datecreate: _d, ...resto }) => resto),
    pedidos: (await q(db, 'SELECT COUNT(*) AS n FROM llx_commande'))[0],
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
let nuevo: number | undefined;
for (const o of OPS) {
  const id = o.op === 'crear' ? undefined : o.pedido === 'nuevo' ? nuevo : P[o.pedido!];
  const [dp, de] = [await ultimo(dbPhp), await ultimo(dbErpPool)];
  const p = php(o, id);
  const e = await erp(o, id);
  if (o.op === 'crear' && p.id) nuevo = p.id;
  const sp = await estado(dbPhp, p.id ?? id, dp);
  const se = await estado(dbErpPool, e.id ?? id ?? p.id, de);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  if (p.resultado === e.resultado && distintos.length === 0) {
    iguales++;
    console.log(`  igual      ${o.nombre}: ${e.resultado}`);
    continue;
  }
  if (o.esperada)
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p.resultado} · ERP ${e.resultado} — ${o.esperada}`,
    );
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p.resultado} · ERP ${e.resultado}`);
  }
  for (const k of distintos)
    console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
  // Una esperada que creó el pedido solo en PHP: se borra para que los ids sigan iguales.
  if (o.esperada && p.id && !e.id) {
    await q(dbPhp, 'DELETE FROM llx_element_contact WHERE element_id = ?', [p.id]);
    await q(dbPhp, 'DELETE FROM llx_commande_extrafields WHERE fk_object = ?', [p.id]);
    await q(dbPhp, 'DELETE FROM llx_commande WHERE rowid = ?', [p.id]);
    await q(dbPhp, `ALTER TABLE llx_commande AUTO_INCREMENT = ${p.id}`);
  }
}
console.log(`\nRechazos de erp-node:\n  ${errores.join('\n  ')}`);
await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
console.log(
  `\n${iguales} iguales, ${diferencias} diferencias, ${OPS.length - iguales - diferencias} esperadas.`,
);
process.exit(diferencias === 0 ? 0 : 1);
