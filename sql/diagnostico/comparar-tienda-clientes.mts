/**
 * Comparador de "Clientes" de la tienda en línea: la página real custom/integrosecommerce/clientes.php
 * (php/tienda-copia.php, una petición por proceso) contra erp-node (ClientesTiendaService), cada
 * uno en su COPIA y erp-node con los permisos de producción. Siembra terceros y contactos marcados
 * en varios estados (iguales en las dos copias), compara el listado de cada tipo y estado, la
 * búsqueda y "Encolar todos los marcados" con las filas de llx_integrosecommerce_customer. Nunca
 * llama a la tienda: la URL de las copias apunta a 127.0.0.1:9 y el puente rechaza los envíos.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tienda-clientes.mts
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
const { ClientesTiendaRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/clientes-tienda.repositorio.js');
const { ClientesTiendaService } =
  await import('../../libs/domain/src/tienda-en-linea/clientes-tienda.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tiendac_php';
const COPIA_ERP = 'mercaboy_prueba_tiendac_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tiendac-${process.pid}.sql`);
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
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpAdmin = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, []);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
let limpio = false;
const limpiar = () => {
  if (limpio) return;
  limpio = true;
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
};
process.on('exit', limpiar);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// Nunca hacia la tienda real.
for (const db of [dbPhp, dbErpAdmin]) {
  await db.query(
    "UPDATE llx_const SET value = 'http://127.0.0.1:9/api/integracion/v1' WHERE name = 'INTEGROSECOMMERCE_URL'",
  );
}

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const servicio = new ClientesTiendaService(
  new ClientesTiendaRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbErpServicios as never),
);

interface RespuestaPhp {
  ids: number[];
  filas: number[];
  total: number | null;
  resumen: string | null;
  redireccion: string | null;
}
const php = (get: Record<string, unknown>, post: Record<string, unknown> = {}): RespuestaPhp => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tienda-copia.php',
    ],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        PETICION: JSON.stringify({ pagina: 'clientes.php', get, post }),
      },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as RespuestaPhp;
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 600)}\n      ERP ${jb.slice(0, 600)}`);
  }
};

const cola = async (db: Pool) =>
  q(
    db,
    `SELECT element, fk_object, pending, date_change IS NOT NULL cambio,
            date_change > UTC_TIMESTAMP() - INTERVAL 1 MINUTE reciente, store_id, last_action,
            error_type
       FROM llx_integrosecommerce_customer ORDER BY element, fk_object`,
  );

// ── Siembra (igual en las dos copias): por tipo, 6 marcados y 1 desmarcado que ya estuvo en la
// cola: nunca enviado, pendiente, enviado, omitido, con error de datos y con error de red.
const terceros = (
  await q(dbPhp, `SELECT rowid FROM llx_societe WHERE email LIKE '%@%' ORDER BY rowid LIMIT 7`)
).map((f) => Number(f.rowid));
// El banco puede no tener contactos: se crean 7 iguales en las dos copias.
for (const db of [dbPhp, dbErpAdmin]) {
  const [c] = await q(db, `SELECT COUNT(*) n FROM llx_socpeople WHERE email LIKE '%@%'`);
  for (let i = Number(c?.n ?? 0); i < 7; i++) {
    await db.query(
      `INSERT INTO llx_socpeople (rowid, entity, fk_soc, datec, firstname, lastname, email, statut, fk_user_creat)
       VALUES (?, 1, ?, NOW(), 'Prueba', ?, ?, 1, 1)`,
      [900001 + i, terceros[0], `Tienda ${i + 1}`, `contacto${i + 1}@prueba.co`],
    );
  }
}
const contactos = (
  await q(dbPhp, `SELECT rowid FROM llx_socpeople WHERE email LIKE '%@%' ORDER BY rowid LIMIT 7`)
).map((f) => Number(f.rowid));
if (terceros.length < 7 || contactos.length < 7) throw new Error('Faltan terceros o contactos');
for (const db of [dbPhp, dbErpAdmin]) {
  for (const [tipo, ids, tabla] of [
    ['societe', terceros, 'llx_societe_extrafields'],
    ['contact', contactos, 'llx_socpeople_extrafields'],
  ] as const) {
    for (const [i, id] of ids.entries()) {
      const [hay] = await q(db, `SELECT rowid FROM ${tabla} WHERE fk_object = ?`, [id]);
      const marcado = i < 6 ? 1 : 0;
      if (hay)
        await db.query(`UPDATE ${tabla} SET sync_ecommerce = ? WHERE fk_object = ?`, [marcado, id]);
      else
        await db.query(`INSERT INTO ${tabla} (fk_object, sync_ecommerce) VALUES (?, ?)`, [
          id,
          marcado,
        ]);
    }
    const filas: Array<
      [number, number, number | null, string | null, string | null, string | null]
    > = [
      // id, pending, store_id, last_action, error_type, last_error
      [ids[1]!, 1, null, null, null, null],
      [ids[2]!, 0, 501, 'creado', null, null],
      [ids[3]!, 0, null, 'omitido', null, 'Sin correo válido'],
      [ids[4]!, 0, null, null, 'datos', 'Documento inválido'],
      [ids[5]!, 0, 502, 'actualizado', 'red', 'timeout'],
      [ids[6]!, 0, 503, 'creado', null, null],
    ];
    for (const [id, pend, store, accion, tipoError, error] of filas) {
      await db.query(
        `INSERT INTO llx_integrosecommerce_customer
           (element, fk_object, pending, date_change, store_id, last_action, error_type, last_error,
            date_sync, date_error)
         VALUES (?, ?, ?, '2026-11-20 15:00:00', ?, ?, ?, ?, '2026-11-20 16:00:00', ?)`,
        [tipo, id, pend, store, accion, tipoError, error, tipoError ? '2026-11-21 10:00:00' : null],
      );
    }
  }
}

console.log('Listados');
const listar = async (tipo: 'societe' | 'contact', estado: string | null, buscar?: string) => {
  const r = await servicio.consultar(tipo, 1, {
    desde: 0,
    cantidad: 500,
    filtros: [
      ...(estado ? [{ campo: 'estado', operador: 'igual', valores: [estado] }] : []),
      ...(buscar ? [{ campo: 'nombre', operador: 'contiene', valores: [buscar] }] : []),
    ],
  });
  return { ids: r.filas.map((f) => f.id).sort((a, b) => a - b), total: r.total };
};
/**
 * clientes.php pone en el enlace y en "Sincronizar" `$o->rowid`, pero su consulta trae
 * `s.rowid, …, q.*` y el rowid de la cola pisa el del tercero o contacto (corregido en erp-node).
 * Para comparar se traduce el id de la cola; las filas sin cola conservan el suyo.
 */
const colaA = new Map(
  (await q(dbPhp, `SELECT rowid, fk_object FROM llx_integrosecommerce_customer`)).map((f) => [
    Number(f.rowid),
    Number(f.fk_object),
  ]),
);
let errados = 0;
const totalesPhp: Array<[string, number | null, number]> = [];
/** Marcados del tipo que nunca entraron a la cola: en el PHP salen con id vacío (0). */
const sinCola = async (tipo: string, search?: string) => {
  const o =
    tipo === 'societe'
      ? { t: 'llx_societe', e: 'llx_societe_extrafields', n: 's.nom' }
      : {
          t: 'llx_socpeople',
          e: 'llx_socpeople_extrafields',
          n: "CONCAT_WS(' ', s.firstname, s.lastname)",
        };
  return (
    await q(
      dbPhp,
      `SELECT s.rowid FROM ${o.t} s JOIN ${o.e} ef ON ef.fk_object = s.rowid AND ef.sync_ecommerce = 1
        LEFT JOIN llx_integrosecommerce_customer c ON c.element = ? AND c.fk_object = s.rowid
        WHERE c.rowid IS NULL ${search ? `AND ${o.n} LIKE ?` : ''} ORDER BY s.rowid`,
      search ? [tipo, `%${search}%`] : [tipo],
    )
  ).map((f) => Number(f.rowid));
};
const phpLista = async (tipo: string, estado: string, search?: string) => {
  const p = php({ tipo, estado, limit: 500, ...(search ? { search } : {}) });
  const vacios = estado === 'errores' ? [] : await sinCola(tipo, search);
  let v = 0;
  const ids = p.filas
    .map((id) => {
      if (id === 0) return vacios[v++] ?? 0;
      const real = colaA.get(id) ?? id;
      if (real !== id) errados++;
      return real;
    })
    .sort((a, b) => a - b);
  totalesPhp.push([`${tipo} ${estado}${search ? ' ' + search : ''}`, p.total, ids.length]);
  return { ids };
};
const ESTADO_ERP: Record<string, string | null> = { todos: null, pendientes: 'pendiente' };
for (const tipo of ['societe', 'contact'] as const) {
  for (const estado of ['todos', 'pendientes', 'errores']) {
    const p = await phpLista(tipo, estado);
    let e: { ids: number[]; total: number };
    if (estado === 'errores') {
      // clientes.php "Con errores" = cualquier error_type; en erp-node, el estado "error".
      e = await listar(tipo, 'error');
    } else e = await listar(tipo, ESTADO_ERP[estado] ?? null);
    comparar(`${tipo} ${estado}`, p.ids, e.ids);
    comparar(`${tipo} ${estado}: total`, p.ids.length, e.total);
  }
}
{
  const [f] = await q(dbPhp, `SELECT nom FROM llx_societe WHERE rowid = ?`, [terceros[2]]);
  const palabra = String(f?.nom ?? '').split(' ')[0] ?? '';
  comparar(
    `societe nombre "${palabra}"`,
    (await phpLista('societe', 'todos', palabra)).ids,
    (await listar('societe', null, palabra)).ids,
  );
}
comparar(
  'enlaces del listado con el id del cliente',
  0,
  errados,
  `el PHP puso el id de la cola en ${errados} filas (corregido en erp-node)`,
);
for (const [nombre, total, filas] of totalesPhp) {
  comparar(
    `total que muestra el PHP: ${nombre}`,
    filas,
    total,
    total === 0 && filas > 0
      ? 'clientes.php muestra 0: su conteo SELECT COUNT(*) FROM (… s.rowid, q.*) t falla por la columna rowid repetida'
      : undefined,
  );
}

console.log('Acciones');
for (const tipo of ['societe', 'contact'] as const) {
  php({ action: 'syncall', tipo });
  const r = await servicio.encolarTodos(tipo, 1);
  comparar(`${tipo}: encolar todos los marcados (cantidad)`, 6, r.clientes);
}
comparar('encolar todos: filas de la cola', await cola(dbPhp), await cola(dbErpAdmin));

console.log('Resumen y validaciones');
const resumen = await servicio.resumen('societe', 1);
comparar(
  'resumen terceros tras encolar',
  { marcados: 6, enTienda: 3, pendientes: 6, errores: 0 },
  resumen,
);
const error = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return 'aceptada';
  } catch (e) {
    return (e as { getStatus?: () => number }).getStatus?.() ?? String(e);
  }
};
comparar(
  'cliente que no existe → 404',
  404,
  await error(() => servicio.marcarPendientes('societe', 1, { ids: [999999999] })),
);
comparar(
  'marcar pendientes de un contacto',
  'aceptada',
  await error(() => servicio.marcarPendientes('contact', 1, { ids: [contactos[6]!] })),
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias === 0 ? 0 : 1);
