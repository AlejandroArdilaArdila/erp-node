/**
 * Comparador del envío a la tienda en línea (EN1, productos): el motor real del ERP clásico
 * (EcommerceSync::syncPending y syncProducts, php/tienda-envio-copia.php) contra
 * EnvioTiendaService de erp-node, cada uno con su copia y su tienda falsa
 * (tienda-falsa-envio.mjs en 127.0.0.1: nada habla con la tienda real).
 *
 * Compara las peticiones que recibe cada tienda (en orden, con las imágenes como md5) y cómo queda
 * la cola llx_integrosecommerce_product.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tienda-envio.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawn, spawnSync } = await import('node:child_process');
const { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { EnvioTiendaRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/envio-tienda.repositorio.js');
const { EnvioTiendaService } =
  await import('../../libs/domain/src/tienda-en-linea/envio-tienda.service.js');
const { ProductosTiendaRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/productos-tienda.repositorio.js');
const { ClienteTienda } = await import('../../libs/domain/src/tienda-en-linea/cliente-tienda.js');

const env = process.env;
const P = 'mercaboy_prueba_envio_php';
const E = 'mercaboy_prueba_envio_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const tmp = join(tmpdir(), `envio-tienda-${process.pid}`);
const DOCS = join(tmp, 'documentos-prueba');
mkdirSync(join(DOCS, 'produit'), { recursive: true });
const volcado = join(tmp, 'volcado.sql');
const copiar = (de: string, a: string) => {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${de} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${a}; CREATE DATABASE ${a} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${a} < ${volcado}`], { env: mysqlEnv });
  rmSync(volcado);
};
const tiendas: Array<ReturnType<typeof spawn>> = [];
let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  for (const t of tiendas) t.kill();
  borrarLimitado();
  rmSync(tmp, { recursive: true, force: true });
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}; DROP DATABASE IF EXISTS ${E}`],
      { env: mysqlEnv },
    );
  }
};
process.on('exit', limpiar);
copiar(ORIGEN, P);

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
const q = async (d: Pool, s: string, p: unknown[] = []) =>
  ((await d.query(s, p)) as unknown as [Filas])[0];

// ── Siembra (en la copia PHP, que luego se duplica) ──
const PUERTO_P = 4391;
const PUERTO_E = 4392;
const db0 = pool(P);
await db0.query(
  `DELETE FROM llx_const WHERE name IN ('INTEGROSECOMMERCE_URL', 'INTEGROSECOMMERCE_API_KEY',
     'INTEGROSECOMMERCE_ULTIMA_EJECUCION')`,
);
await db0.query(
  `INSERT INTO llx_const (name, entity, value, type, visible) VALUES
     ('INTEGROSECOMMERCE_URL', 1, 'http://127.0.0.1:PUERTO', 'chaine', 0),
     ('INTEGROSECOMMERCE_API_KEY', 1, 'i365_comparador', 'chaine', 0)`,
);
// Productos pendientes por datos que nunca llegaron: vuelven a intentarse.
await db0.query(
  `UPDATE llx_integrosecommerce_product SET error_type = NULL, attempts = 0
    WHERE fk_product IN (5374, 6317, 6360, 6376, 7317, 8106, 9099, 9617)`,
);
await db0.query('UPDATE llx_product SET tva_tx = 8 WHERE rowid = 6360'); // IVA que la tienda no acepta
await db0.query('UPDATE llx_product SET price_ttc = 0 WHERE rowid = 6376'); // sin precio
await db0.query('UPDATE llx_product SET tosell = 0 WHERE rowid IN (8106, 7770)'); // fuera de venta
// En la tienda, pero ya sin "E-Commerce" y sin pasar por los avisos: la conciliación lo retira.
await db0.query(
  `UPDATE llx_product_extrafields SET ecommerce = 0, tms = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 MINUTE)
    WHERE fk_object = 7771`,
);
await db0.query(
  `UPDATE llx_integrosecommerce_product SET date_sync = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)
    WHERE fk_product = 7771`,
);
// Una venta movió el stock mientras se enviaba (marca posterior al inicio de la carga).
await db0.query(
  `UPDATE llx_integrosecommerce_product SET date_stock = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 10 MINUTE)
    WHERE fk_product = 9203`,
);
// Producto borrado en el ERP que estaba en la tienda.
await db0.query(
  `INSERT INTO llx_integrosecommerce_product (fk_product, ref, store_id, stock_pending, date_stock)
   VALUES (99999991, 'BORRADO-1', 5, 1, UTC_TIMESTAMP())`,
);
// Imágenes: dos archivos con su orden de la ficha (b antes que a) y una miniatura que no cuenta.
const carpeta = join(DOCS, 'produit', '16585');
mkdirSync(join(carpeta, 'thumbs'), { recursive: true });
writeFileSync(join(carpeta, 'a.png'), Buffer.from('imagen-a-'.repeat(50)));
writeFileSync(join(carpeta, 'b.JPG'), Buffer.from('imagen-b-'.repeat(80)));
writeFileSync(join(carpeta, 'nota.txt'), 'no es imagen');
writeFileSync(join(carpeta, 'thumbs', 'a_small.png'), 'miniatura');
await db0.query(
  `INSERT INTO llx_ecm_files (ref, label, entity, filepath, filename, src_object_type, position,
     fullpath_orig, gen_or_uploaded, date_c)
   VALUES ('x1', 'x', 1, 'produit/16585', 'b.JPG', 'product', 1, '', 'uploaded', NOW()),
          ('x2', 'y', 1, 'produit/16585', 'a.png', 'product', 2, '', 'uploaded', NOW())`,
);
// Lo que ya está en la tienda (para la tienda falsa).
const prefijo = 'ERP';
const existentes = (
  await q(
    db0,
    `SELECT s.fk_product, COALESCE(p.ref, s.ref) AS ref, s.store_id
       FROM llx_integrosecommerce_product s LEFT JOIN llx_product p ON p.rowid = s.fk_product
      WHERE s.store_id IS NOT NULL`,
  )
).map((f) => [`${prefijo}-${String(f.fk_product)}`, String(f.ref), Number(f.store_id)]);
writeFileSync(join(tmp, 'existentes.json'), JSON.stringify(existentes));
await db0.end();
copiar(P, E);
for (const [base, puerto] of [
  [P, PUERTO_P],
  [E, PUERTO_E],
] as const) {
  const d = pool(base);
  await d.query(`UPDATE llx_const SET value = ? WHERE name = 'INTEGROSECOMMERCE_URL'`, [
    `http://127.0.0.1:${puerto}`,
  ]);
  await d.end();
}

const arrancar = async (puerto: number, registro: string) => {
  const t = spawn('node', ['sql/diagnostico/tienda-falsa-envio.mjs'], {
    env: {
      ...env,
      PUERTO: String(puerto),
      REGISTRO: registro,
      EXISTENTES: join(tmp, 'existentes.json'),
      FALLA: '8067',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  tiendas.push(t);
  await new Promise<void>((ok) => t.stdout?.once('data', () => ok()));
};
const REG_P = join(tmp, 'php.jsonl');
const REG_E = join(tmp, 'erp.jsonl');
await arrancar(PUERTO_P, REG_P);
await arrancar(PUERTO_E, REG_E);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, []);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const servicio = new EnvioTiendaService(
  new EnvioTiendaRepositorio(dbErp),
  new ProductosTiendaRepositorio(dbErp),
  {
    conexionGuardada: async () => ({
      url: `http://127.0.0.1:${PUERTO_E}`,
      clave: 'i365_comparador',
    }),
  } as never,
  new ClienteTienda(),
  { dolibarrDocumentsRoot: DOCS } as never,
  new TransaccionesLegado(dbErp, dbServicios as never),
);

const php = (peticion: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tienda-envio-copia.php',
    ],
    {
      env: { ...env, COPIA: P, DOCUMENTOS: DOCS, PETICION: JSON.stringify(peticion) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()} ${r.stdout.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as {
    resumen: Record<string, number | string[] | Record<string, number>>;
  };
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb && !esperada) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})${ja === jb ? ' [ahora iguales]' : ''}`);
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 3000)}\n      ERP ${jb.slice(0, 3000)}`);
  }
};
const peticiones = (archivo: string) =>
  existsSync(archivo)
    ? readFileSync(archivo, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { ruta: string })
        .filter((x) => x.ruta.startsWith('/productos'))
    : [];
const cola = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT fk_product, ref, store_id, external_id, data_pending, price_pending, image_pending,
              stock_pending, images_hash, last_action, last_error, error_type, attempts, no_sync,
              date_sync IS NOT NULL AS enviado, date_error IS NOT NULL AS con_error
         FROM llx_integrosecommerce_product
        WHERE fk_product IN (5374, 6317, 6360, 6376, 6874, 7317, 7770, 7771, 8106, 8402, 9099,
                             9617, 99999991)
        ORDER BY fk_product`,
    )
  ).map((f) => Object.values(f));
const resumen = (r: Record<string, unknown>) => ({
  total: r.total,
  creados: r.creados,
  actualizados: r.actualizados,
  retirados: r.retirados,
  omitidos: r.omitidos,
  errores: r.errores,
  detalle: Object.values(r.detalle as Record<string, string>).sort(),
});

console.log('1. Tarea programada (pendientes)');
const a1 = php({ funcion: 'pendientes' });
const b1 = await servicio.enviarPendientes(1, 240);
comparar('resumen', resumen(a1.resumen), resumen(b1 as never));
const pp1 = peticiones(REG_P);
const pe1 = peticiones(REG_E);
comparar('cantidad de peticiones a /productos', pp1.length, pe1.length);
for (let i = 0; i < Math.max(pp1.length, pe1.length); i++) {
  comparar(`petición ${i + 1} (${pp1[i]?.ruta ?? pe1[i]?.ruta})`, pp1[i], pe1[i]);
}
comparar('cola', await cola(dbP), await cola(dbE));
const stock9203 = async (d: Pool) =>
  (await q(d, 'SELECT stock_pending FROM llx_integrosecommerce_product WHERE fk_product = 9203'))[0]
    ?.stock_pending;
comparar(
  'stock que cambió durante el envío',
  await stock9203(dbP),
  await stock9203(dbE),
  'el ERP clásico limpiaba la marca y ese stock no se enviaba nunca; erp-node la deja pendiente',
);
const ultima = async (d: Pool) => {
  const [f] = await q(
    d,
    `SELECT value FROM llx_const WHERE name = 'INTEGROSECOMMERCE_ULTIMA_EJECUCION' AND entity = 0`,
  );
  const v = JSON.parse(String(f?.value ?? '{}')) as Record<string, unknown>;
  delete v.fecha;
  return v;
};
comparar(
  'última ejecución',
  await ultima(dbP),
  await ultima(dbE),
  'EN1 solo envía productos: los clientes van en EN2 (null)',
);

console.log('\n2. Sincronizar un producto, reenviando imágenes');
writeFileSync(REG_P, '');
writeFileSync(REG_E, '');
const a2 = php({ funcion: 'productos', ids: [6874], forzar: true });
const b2 = await servicio.enviarProductos([6874], true);
comparar('resumen', resumen(a2.resumen), resumen(b2 as never));
comparar('peticiones', peticiones(REG_P), peticiones(REG_E));
comparar('cola', await cola(dbP), await cola(dbE));

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
