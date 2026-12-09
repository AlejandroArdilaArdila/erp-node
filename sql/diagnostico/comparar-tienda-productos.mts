/**
 * Comparador de "Productos a sincronizar" de la tienda en línea: la página real
 * custom/integrosecommerce/productos.php (php/tienda-productos-copia.php, una petición por proceso)
 * contra erp-node (ProductosTiendaService), cada uno en su COPIA y erp-node con los permisos de
 * producción. Compara el resumen, el listado de cada estado y las acciones (excluir, incluir, marcar
 * como pendientes, encolar todos) con las filas de llx_integrosecommerce_product. Nunca llama a la
 * tienda: en las copias la URL apunta a 127.0.0.1:9 y el puente rechaza las acciones de envío.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tienda-productos.mts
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
const { ProductosTiendaRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/productos-tienda.repositorio.js');
const { ProductosTiendaService } =
  await import('../../libs/domain/src/tienda-en-linea/productos-tienda.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tienda_php';
const COPIA_ERP = 'mercaboy_prueba_tienda_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tienda-${process.pid}.sql`);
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
const servicio = new ProductosTiendaService(
  new ProductosTiendaRepositorio(dbErp),
  new TransaccionesLegado(dbErp, dbErpServicios as never),
);

interface RespuestaPhp {
  ids: number[];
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
      'sql/diagnostico/php/tienda-productos-copia.php',
    ],
    {
      env: { ...env, COPIA: COPIA_PHP, PETICION: JSON.stringify({ get, post }) },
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
    `SELECT fk_product, ref, data_pending, price_pending, image_pending, stock_pending,
            date_data IS NOT NULL dd, date_price IS NOT NULL dp, date_image IS NOT NULL di,
            date_stock IS NOT NULL ds, store_id, last_action, error_type, attempts, no_sync
       FROM llx_integrosecommerce_product ORDER BY fk_product`,
  );
/** Fechas de marcado de esos productos: recién puestas (último minuto) o no. */
const recientes = async (db: Pool, ids: number[]) =>
  q(
    db,
    `SELECT fk_product, date_data > UTC_TIMESTAMP() - INTERVAL 1 MINUTE a,
            date_price > UTC_TIMESTAMP() - INTERVAL 1 MINUTE b,
            date_image > UTC_TIMESTAMP() - INTERVAL 1 MINUTE c,
            date_stock > UTC_TIMESTAMP() - INTERVAL 1 MINUTE d
       FROM llx_integrosecommerce_product WHERE fk_product IN (${ids.join(',')}) ORDER BY fk_product`,
  );
const compararCola = async (nombre: string) =>
  comparar(`${nombre}: filas de la cola`, await cola(dbPhp), await cola(dbErpAdmin));

// ── Casos sembrados (iguales en las dos copias): un error de red, uno excluido y uno fuera de la
// tienda con fila en la cola.
const [conTienda] = await q(
  dbPhp,
  `SELECT fk_product FROM llx_integrosecommerce_product WHERE store_id IS NOT NULL AND error_type IS NULL
    ORDER BY fk_product LIMIT 3`,
);
const sembrados = (
  await q(
    dbPhp,
    `SELECT fk_product FROM llx_integrosecommerce_product WHERE store_id IS NOT NULL AND error_type IS NULL
      AND data_pending = 0 ORDER BY fk_product LIMIT 3`,
  )
).map((f) => Number(f.fk_product));
if (!conTienda || sembrados.length < 3) throw new Error('La copia no tiene productos en la tienda');
for (const db of [dbPhp, dbErpAdmin]) {
  await db.query(
    `UPDATE llx_integrosecommerce_product SET error_type = 'red', last_error = 'timeout', attempts = 3
      WHERE fk_product = ?`,
    [sembrados[0]],
  );
  await db.query(`UPDATE llx_integrosecommerce_product SET no_sync = 1 WHERE fk_product = ?`, [
    sembrados[1],
  ]);
  await db.query(`UPDATE llx_product_extrafields SET ecommerce = 0 WHERE fk_object = ?`, [
    sembrados[2],
  ]);
}

// ── Resumen
console.log('Resumen');
{
  const p = php({ estado: 'todos', limit: 5 });
  const e = await servicio.estado();
  const texto =
    `${e.sincronizacion === 'activa' ? 'Sincronización activa' : e.sincronizacion === 'pausa' ? 'En pausa' : 'Sincronización deshabilitada'} ` +
    `${e.publicados} productos marcados E-Commerce · ${e.enTienda} vinculados con la tienda · ` +
    `${e.pendientes} pendientes (datos ${e.datos}, precio ${e.precio}, imagen ${e.imagen}, stock ${e.stock}) · ` +
    `${e.errores} con error de datos · ${e.red} esperando reintento · ${e.excluidos} excluidos`;
  comparar('totales', (p.resumen ?? '').split(' | ')[0], texto);
  const u = e.ultimaEjecucion;
  const ultima = u
    ? `Última ejecución: ${u.fecha.slice(8, 10)}/${u.fecha.slice(5, 7)}/${u.fecha.slice(0, 4)} ` +
      `${String(((Number(u.fecha.slice(11, 13)) + 11) % 12) + 1).padStart(2, '0')}:${u.fecha.slice(14, 16)} ` +
      `${Number(u.fecha.slice(11, 13)) < 12 ? 'AM' : 'PM'} — ${u.total} productos (creados ${u.creados}, ` +
      `actualizados ${u.actualizados}, retirados ${u.retirados}, errores ${u.errores})`
    : null;
  comparar('última ejecución', (p.resumen ?? '').split(' | ')[1] ?? null, ultima);
}

// ── Listados: cada estado, por referencia (todas las filas hasta 500) y un filtro por nombre.
console.log('Listados');
const listar = async (
  estado: string | null,
  extra: Array<{ campo: string; valor: string }> = [],
) => {
  const filtros = [
    ...(estado ? [{ campo: 'estado', operador: 'igual', valores: [estado] }] : []),
    ...extra.map((x) => ({ campo: x.campo, operador: 'contiene', valores: [x.valor] })),
  ];
  const r = await servicio.consultar(1, {
    desde: 0,
    cantidad: 500,
    orden: { campo: 'ref', descendente: false },
    filtros,
  });
  return { ids: r.filas.map((f) => f.id), total: r.total };
};
/**
 * productos.php pone en cada casilla `$o->rowid`, pero su consulta trae `p.rowid, …, q.*` y el rowid
 * de la cola pisa el del producto: las casillas, "Sincronizar" y "Excluir" de una fila apuntan a
 * OTRO producto (el que tiene ese id). Se traduce al producto para comparar el listado.
 */
const colaAProducto = new Map(
  (await q(dbPhp, `SELECT rowid, fk_product FROM llx_integrosecommerce_product`)).map((f) => [
    Number(f.rowid),
    Number(f.fk_product),
  ]),
);
let casillasErradas = 0;
const productosPhp = (p: RespuestaPhp) => ({
  ids: p.ids.map((id) => {
    const real = colaAProducto.get(id) ?? id;
    if (real !== id) casillasErradas++;
    return real;
  }),
  total: p.total,
});
for (const estado of [
  'pendientes',
  'errores',
  'sinvincular',
  'omitidos',
  'excluidos',
  'aldia',
  'todos',
]) {
  const p = php({ estado, limit: 500, sortfield: 'p.ref', sortorder: 'ASC' });
  const e = await listar(estado === 'todos' ? null : estado);
  comparar(`estado ${estado}`, productosPhp(p), e);
}
{
  const [f] = await q(dbPhp, `SELECT label FROM llx_product WHERE rowid = ?`, [sembrados[0]]);
  const palabra = String(f?.label ?? '').split(' ')[0] ?? '';
  const p = php({
    estado: 'todos',
    search_label: palabra,
    limit: 500,
    sortfield: 'p.ref',
    sortorder: 'ASC',
  });
  comparar(
    `nombre contiene "${palabra}"`,
    productosPhp(p),
    await listar(null, [{ campo: 'nombre', valor: palabra }]),
  );
}


comparar(
  'casillas del listado con el id del producto',
  0,
  casillasErradas,
  `el PHP puso el id de la cola en ${casillasErradas} casillas (corregido en erp-node)`,
);

// ── Acciones
console.log('Acciones');
const ids = [sembrados[0]!, sembrados[2]!];
php({}, { massaction: 'excluir', toselect: ids.map(String), estado: 'todos' });
await servicio.excluir(1, { ids, excluir: true });
await compararCola('excluir');
php({ action: 'incluir', id: sembrados[1] });
await servicio.excluir(1, { ids: [sembrados[1]], excluir: false });
await compararCola('incluir uno');
php({}, { massaction: 'encolar', toselect: sembrados.map(String) });
await servicio.marcarPendientes(1, { ids: sembrados });
await compararCola('marcar como pendientes');
comparar(
  'marcar: fechas recién puestas',
  await recientes(dbPhp, sembrados),
  await recientes(dbErpAdmin, sembrados),
);
php({ action: 'encolar_todos', confirm: 'yes' });
const todos = await servicio.encolarTodos(1);
await compararCola('encolar todos');
const [pub] = await q(dbPhp, `SELECT COUNT(*) n FROM llx_product_extrafields WHERE ecommerce = 1`);
comparar('encolar todos: productos marcados', Number(pub?.n), todos.productos);
{
  const p = php({ estado: 'pendientes', limit: 500, sortfield: 'p.ref', sortorder: 'ASC' });
  comparar('pendientes tras encolar todos', productosPhp(p), await listar('pendientes'));
}

// ── Errores de erp-node
console.log('Validaciones');
const error = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return 'aceptada';
  } catch (e) {
    return (e as { getStatus?: () => number }).getStatus?.() ?? String(e);
  }
};
comparar(
  'producto que no existe → 404',
  404,
  await error(() => servicio.excluir(1, { ids: [999999999], excluir: true })),
);
comparar('sin productos → 400', 400, await error(() => servicio.marcarPendientes(1, { ids: [] })));

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias === 0 ? 0 : 1);
