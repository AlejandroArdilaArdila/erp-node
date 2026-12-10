/**
 * Comparador de Categorías de la tienda: la página real custom/integrosecommerce/admin/categorias.php
 * (por php/tienda-categorias-copia.php) contra erp-node (CategoriasTiendaService), cada uno en su
 * COPIA y erp-node con los permisos de producción. Las dos copias apuntan a una tienda falsa local
 * (tienda-falsa.mjs en 127.0.0.1): nada habla con la tienda real.
 *
 * Listado, guardar (cambiar, quitar, sin cambio, reenviar productos), asociar por nombre, una
 * categoría de la tienda que ya no existe, no administrador y tienda caída.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tienda-categorias.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawn, spawnSync } = await import('node:child_process');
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
const { TiendaConfigRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/tienda-config.repositorio.js');
const { TiendaConfigService } =
  await import('../../libs/domain/src/tienda-en-linea/tienda-config.service.js');
const { ClienteTienda } = await import('../../libs/domain/src/tienda-en-linea/cliente-tienda.js');
const { CategoriasTiendaRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/categorias-tienda.repositorio.js');
const { CategoriasTiendaService } =
  await import('../../libs/domain/src/tienda-en-linea/categorias-tienda.service.js');
const { CategoriasWebRepositorio } =
  await import('../../libs/domain/src/categorias/categorias-web.repositorio.js');
const { CategoriasWebService } =
  await import('../../libs/domain/src/categorias/categorias-web.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tiendacat_php';
const COPIA_ERP = 'mercaboy_prueba_tiendacat_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tiendacat-${process.pid}.sql`);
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
const conScript = env.SIN_SCRIPT ? [] : ['sql/2026-12-10_tienda-categorias.sql'];
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, conScript);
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

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const config = new TiendaConfigService(
  new TiendaConfigRepositorio(dbErp),
  constantes,
  transacciones,
  new ClienteTienda(),
);
const categoriasWeb = new CategoriasWebService(
  new CategoriasWebRepositorio(dbErp),
  transacciones,
  constantes,
  {} as never,
  {} as never,
);
const servicioTienda = new CategoriasTiendaService(
  new CategoriasTiendaRepositorio(dbErp),
  config,
  constantes,
  transacciones,
);

const php = (p: Record<string, unknown>, copia = COPIA_PHP): Record<string, unknown> => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tienda-categorias-copia.php',
    ],
    { env: { ...env, COPIA: copia, PETICION: JSON.stringify(p) }, maxBuffer: 16 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as Record<
    string,
    unknown
  >;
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
    console.log(
      `  ~ ${nombre} (ESPERADA: ${esperada})\n      PHP ${ja.slice(0, 1500)}\n      ERP ${jb.slice(0, 1500)}`,
    );
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 1500)}\n      ERP ${jb.slice(0, 1500)}`);
  }
};
const erp = async (f: () => Promise<unknown>): Promise<Record<string, unknown>> => {
  try {
    return { ok: true, ...((await f()) as Record<string, unknown>) };
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (r?.error) return { ok: false, error: r.error };
    throw e;
  }
};

// ── Tienda falsa con las categorías que ya usan las asociaciones del banco, con los nombres de
// las categorías del ERP (para asociar por nombre), una subcategoría repetida y un pasillo extra.
const PUERTO = 4398;
const mapeos = await q(
  dbPhp,
  `SELECT m.store_categoria AS a, IFNULL(m.store_subcategoria, '') AS s, c.label
     FROM llx_integrosecommerce_category m JOIN llx_categorie c ON c.rowid = m.fk_categorie
    ORDER BY m.store_categoria, m.store_subcategoria`,
);
const titulo = (slug: string) => slug.replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase());
const pasillos = new Map<
  string,
  { slug: string; nombre: string; subcategorias: Array<{ slug: string; nombre: string }> }
>();
for (const m of mapeos) {
  const a = String(m.a);
  const p = pasillos.get(a) ?? { slug: a, nombre: titulo(a), subcategorias: [] };
  if (m.s !== '' && !p.subcategorias.some((x) => x.slug === m.s)) {
    p.subcategorias.push({ slug: String(m.s), nombre: String(m.label) });
  }
  pasillos.set(a, p);
}
const lista = [...pasillos.values()];
// Subcategoría con el mismo nombre en dos pasillos: no se asocia a ninguna por nombre.
const primera = lista[0]?.subcategorias[0];
if (primera && lista[1]) lista[1].subcategorias.push({ slug: 'repetida', nombre: primera.nombre });
lista.push({ slug: 'mascotas', nombre: 'Mascotas', subcategorias: [] });
const tienda = spawn('node', ['sql/diagnostico/tienda-falsa.mjs'], {
  env: { ...env, PUERTO: String(PUERTO), CATEGORIAS: JSON.stringify(lista) },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise<void>((ok) => tienda.stdout?.once('data', () => ok()));
process.on('exit', () => tienda.kill());

for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `DELETE FROM llx_const WHERE name IN ('INTEGROSECOMMERCE_URL', 'INTEGROSECOMMERCE_API_KEY')`,
  );
  await q(
    db,
    `INSERT INTO llx_const (name, entity, value, type, visible) VALUES
       ('INTEGROSECOMMERCE_URL', 1, 'http://127.0.0.1:${PUERTO}', 'chaine', 0),
       ('INTEGROSECOMMERCE_API_KEY', 1, 'i365_comparador', 'chaine', 0)`,
  );
}
const actor = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 } as never;
/** Como el controlador: la lista de categorías del ERP sale de CategoriasWebService. */
const categoriasTienda = {
  pantalla: async (a: never) =>
    servicioTienda.pantalla(a, await categoriasWeb.arbol(a, 'producto')),
  guardar: async (a: never, c: unknown) =>
    servicioTienda.guardar(a, c, await categoriasWeb.arbol(a, 'producto')),
  asociarPorNombre: async (a: never) =>
    servicioTienda.asociarPorNombre(a, await categoriasWeb.arbol(a, 'producto')),
};
const [noAdmin] = (
  await q(dbPhp, `SELECT rowid FROM llx_user WHERE admin = 0 AND statut = 1 ORDER BY rowid LIMIT 1`)
).map((f) => Number(f.rowid));
const actorNoAdmin = { id: noAdmin, login: 'x', nombre: 'x', admin: false, entity: 1 } as never;

const asociaciones = (db: Pool) =>
  q(
    db,
    `SELECT fk_categorie, store_categoria, store_subcategoria, auto
       FROM llx_integrosecommerce_category ORDER BY fk_categorie`,
  );
const pendientes = (db: Pool, soloEcommerce: boolean) =>
  q(
    db,
    `SELECT ip.fk_product, ip.data_pending, ip.error_type, ip.attempts
       FROM llx_integrosecommerce_product ip
       LEFT JOIN llx_product_extrafields pe ON pe.fk_object = ip.fk_product
      WHERE ip.data_pending = 1 ${soloEcommerce ? 'AND pe.ecommerce = 1' : ''}
      ORDER BY ip.fk_product`,
  );
const filasErp = (p: {
  filas: Array<{ id: number; productos: number; valor: string; auto: boolean }>;
}) =>
  p.filas
    .map((f) => ({ id: f.id, productos: f.productos, valor: f.valor }))
    .sort((a, b) => a.id - b.id);
const filasPhp = (r: Record<string, unknown>) =>
  (r.filas as Array<{ id: number; productos: number; valor: string }>).sort((a, b) => a.id - b.id);
const autoErp = (p: { filas: Array<{ id: number; auto: boolean }> }) =>
  p.filas
    .filter((f) => f.auto)
    .map((f) => f.id)
    .sort((a, b) => a - b);

// Punto de partida: ningún producto pendiente, para ver cuáles marca guardar.
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `UPDATE llx_integrosecommerce_product SET data_pending = 0, error_type = 'x', attempts = 3`,
  );
}

console.log('Listado');
const l1 = php({ usuario: 1 });
const p1 = await categoriasTienda.pantalla(actor);
comparar('Filas (categoría, productos, asociación)', filasPhp(l1), filasErp(p1));
comparar(
  'Sugeridas por nombre',
  (l1.auto as number[]).sort((a, b) => a - b),
  autoErp(p1),
);
comparar('Con productos sin asociar', l1.sinAsociar, p1.sinAsociar);
comparar('Lee la tienda', l1.error, p1.error);

console.log('Guardar');
const filas = filasErp(p1);
const conValor = filas.filter((f) => f.valor !== '');
const sinValor = filas.filter((f) => f.valor === '' && f.productos > 0);
const opciones = lista.flatMap((a) => [
  `${a.slug}/`,
  ...a.subcategorias.map((s) => `${a.slug}/${s.slug}`),
]);
const cambios = [
  { id: conValor[0]?.id ?? 0, valor: conValor[0]?.valor ?? '' }, // sin cambio
  { id: conValor[1]?.id ?? 0, valor: '' }, // quitar
  { id: conValor[2]?.id ?? 0, valor: 'mascotas/' }, // a un pasillo entero
  { id: (sinValor[0] ?? conValor[3])?.id ?? 0, valor: opciones[1] ?? '' }, // nueva
  { id: conValor[4]?.id ?? 0, valor: conValor[4]?.valor ?? '' }, // sin cambio
];
// Un producto de una categoría que cambia que no va a la tienda ni se ha enviado nunca.
const [fuera] = (
  await q(
    dbPhp,
    `SELECT cp.fk_product FROM llx_categorie_product cp WHERE cp.fk_categorie = ? ORDER BY cp.fk_product LIMIT 1`,
    [cambios[2]?.id],
  )
).map((f) => Number(f.fk_product));
for (const db of [dbPhp, dbErpAdmin]) {
  await q(db, `UPDATE llx_product_extrafields SET ecommerce = 0 WHERE fk_object = ?`, [fuera]);
  await q(db, `DELETE FROM llx_integrosecommerce_product WHERE fk_product = ?`, [fuera]);
}
const formMap = Object.fromEntries(cambios.map((c) => [String(c.id), c.valor]));
const g1 = php({ usuario: 1, post: { action: 'save', map: formMap, reenviar: 1 } });
const r1 = await erp(() => categoriasTienda.guardar(actor, { cambios, reenviar: true }));
const msgPhp = ((g1.mensajes as { mesgs?: string[] }).mesgs ?? [])[0] ?? '';
console.log(`    PHP: ${msgPhp}\n    ERP: ${String(r1.mensaje)}`);
comparar(
  'Mensaje: categorías actualizadas',
  msgPhp.split('.')[0],
  String(r1.mensaje ?? '').split('.')[0],
);
comparar('Asociaciones guardadas', await asociaciones(dbPhp), await asociaciones(dbErpAdmin));
comparar(
  'Productos de E-Commerce pendientes',
  await pendientes(dbPhp, true),
  await pendientes(dbErpAdmin, true),
);
comparar(
  'Todos los productos pendientes',
  (await pendientes(dbPhp, false)).length,
  (await pendientes(dbErpAdmin, false)).length,
  'el ERP actual marcaba también los productos que no van a la tienda; erp-node solo los de E-Commerce o ya enviados',
);
comparar(
  'Mensaje: productos pendientes',
  msgPhp,
  r1.mensaje,
  'cuenta solo los productos que van a la tienda',
);

console.log('Guardar sin reenviar');
for (const db of [dbPhp, dbErpAdmin]) {
  await q(db, `UPDATE llx_integrosecommerce_product SET data_pending = 0`);
}
const cambio2 = [{ id: conValor[5]?.id ?? 0, valor: 'mascotas/' }];
const g2 = php({
  usuario: 1,
  post: { action: 'save', map: { [String(cambio2[0]?.id)]: 'mascotas/' } },
});
const r2 = await erp(() => categoriasTienda.guardar(actor, { cambios: cambio2, reenviar: false }));
comparar('Mensaje', ((g2.mensajes as { mesgs?: string[] }).mesgs ?? [])[0], r2.mensaje);
comparar('Asociaciones', await asociaciones(dbPhp), await asociaciones(dbErpAdmin));
comparar(
  'Sin productos pendientes',
  await pendientes(dbPhp, false),
  await pendientes(dbErpAdmin, false),
);

console.log('Categoría de la tienda que no existe');
const cambio3 = [{ id: conValor[6]?.id ?? 0, valor: 'borrada/vieja' }];
const g3 = php({
  usuario: 1,
  post: { action: 'save', map: { [String(cambio3[0]?.id)]: 'borrada/vieja' } },
});
const r3 = await erp(() => categoriasTienda.guardar(actor, { cambios: cambio3, reenviar: true }));
comparar(
  'Rechazo',
  ((g3.mensajes as { mesgs?: string[] }).mesgs ?? [])[0],
  r3.ok ? r3.mensaje : r3.error,
  'el ERP actual la saltaba en silencio ("0 categorías actualizadas"); erp-node avisa',
);
comparar('Asociaciones sin cambios', await asociaciones(dbPhp), await asociaciones(dbErpAdmin));

console.log('Asociar por nombre');
// Se quitan diez asociaciones (con productos) en las dos copias y se vuelven a sugerir.
const quitar = conValor.slice(7, 17).map((f) => f.id);
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `DELETE FROM llx_integrosecommerce_category WHERE fk_categorie IN (${quitar.join(',')})`,
  );
}
const a1 = php({ usuario: 1, post: { action: 'auto' } });
const r4 = await erp(() => categoriasTienda.asociarPorNombre(actor));
comparar('Mensaje', ((a1.mensajes as { mesgs?: string[] }).mesgs ?? [])[0], r4.mensaje);
comparar('Asociaciones', await asociaciones(dbPhp), await asociaciones(dbErpAdmin));
const l2 = php({ usuario: 1 });
const p2 = await categoriasTienda.pantalla(actor);
comparar('Listado después', filasPhp(l2), filasErp(p2));
comparar(
  'Sugeridas por nombre después',
  (l2.auto as number[]).sort((a, b) => a - b),
  autoErp(p2),
);

console.log('No administrador');
const n1 = php({ usuario: noAdmin, post: { action: 'auto' } });
console.log(`    PHP: prohibido=${String(n1.prohibido)} mensajes=${JSON.stringify(n1.mensajes)}`);
const rn = await erp(() => categoriasTienda.asociarPorNombre(actorNoAdmin));
comparar(
  'No entra',
  {
    permitido:
      !n1.prohibido && n1.filas !== undefined && !(n1.mensajes as Record<string, unknown>).mesgs,
  },
  { permitido: !!rn.ok },
);
comparar('Asociaciones sin cambios', await asociaciones(dbPhp), await asociaciones(dbErpAdmin));

console.log('Tienda caída');
tienda.kill();
await new Promise((ok) => setTimeout(ok, 300));
const c1 = php({ usuario: 1 });
const pc = await categoriasTienda.pantalla(actor);
comparar('Sin categorías de la tienda', c1.filas, pc.categoriasTienda === null ? [] : ['leyó']);
const gc = php({ usuario: 1, post: { action: 'save', map: { [String(conValor[0]?.id)]: '' } } });
const rc = await erp(() =>
  categoriasTienda.guardar(actor, { cambios: [{ id: conValor[0]?.id ?? 0, valor: '' }] }),
);
comparar('No guarda', !!((gc.mensajes as { mesgs?: string[] }).mesgs ?? []).length, !!rc.ok);
comparar('Asociaciones sin cambios', await asociaciones(dbPhp), await asociaciones(dbErpAdmin));

console.log(
  `\n${iguales + diferencias + esperadas} comparaciones: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`,
);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
