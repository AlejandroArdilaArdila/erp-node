/**
 * Comparador del envío a la tienda en línea (EN1 productos, EN2 clientes y promociones): el motor
 * real del ERP clásico (EcommerceSync, php/tienda-envio-copia.php) contra EnvioTiendaService y
 * EnvioClientesTiendaService de erp-node, cada uno con su copia y su tienda falsa
 * (tienda-falsa-envio.mjs en 127.0.0.1: nada habla con la tienda real).
 *
 * Compara las peticiones que recibe cada tienda (en orden, con las imágenes como md5) y cómo quedan
 * las colas de productos, clientes y promociones.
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
const { EnvioClientesTiendaRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/envio-clientes-tienda.repositorio.js');
const { EnvioClientesTiendaService } =
  await import('../../libs/domain/src/tienda-en-linea/envio-clientes-tienda.service.js');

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
// ── Clientes: terceros y contactos marcados, en la cola desde hace un minuto ──
await db0.query('UPDATE llx_integrosecommerce_customer SET pending = 0');
const terceros = (
  await q(
    db0,
    `SELECT rowid FROM llx_societe WHERE client IN (1, 3) AND status = 1 AND entity = 1
      ORDER BY rowid LIMIT 6`,
  )
).map((f) => Number(f.rowid));
// El banco no tiene contactos: se crean tres del primer tercero.
const contactos: number[] = [];
for (let i = 0; i < 3; i++) {
  const [r] = (await db0.query(
    `INSERT INTO llx_socpeople (entity, fk_soc, lastname, firstname, statut, datec, fk_user_creat)
     SELECT 1, rowid, 'Contacto', 'Prueba', 1, NOW(), 1 FROM llx_societe WHERE rowid = ?`,
    [terceros[0]],
  )) as unknown as [{ insertId: number }];
  contactos.push(r.insertId);
}
if (terceros.length < 6 || contactos.length < 3) throw new Error('Faltan terceros o contactos');
const [S1, S2, S3, S4, S5, S6] = terceros as [number, number, number, number, number, number];
const [C1, C2, C3] = contactos as [number, number, number];
const tercero = async (id: number, correo: string, extra = '') =>
  db0.query(
    `UPDATE llx_societe SET email = ?, phone_mobile = '+57 310 555 1234', phone = '601 555 0000',
       siret = 'NIT', siren = '900123456-7', address = 'Calle 1 # 2-3' ${extra} WHERE rowid = ?`,
    [correo, id],
  );
await tercero(S1, 'Uno@Ejemplo.CO');
await tercero(S2, 'dos@ejemplo.co');
await tercero(S3, 'sin-correo');
await tercero(S4, 'falla@ejemplo.co');
await tercero(S5, 'cinco@ejemplo.co', ', client = 2');
await tercero(S6, 'seis@ejemplo.co', ', status = 0');
await db0.query(
  `UPDATE llx_socpeople SET email = 'contacto@ejemplo.co', phone_mobile = '3201112233',
     statut = 1, address = '' WHERE rowid IN (?, ?, ?)`,
  [C1, C2, C3],
);
await db0.query(`UPDATE llx_socpeople SET firstname = '', lastname = '' WHERE rowid = ?`, [C1]);
await db0.query(`UPDATE llx_socpeople SET firstname = 'Ana', lastname = 'Ruiz' WHERE rowid = ?`, [
  C2,
]);
await db0.query(`UPDATE llx_socpeople SET statut = 0 WHERE rowid = ?`, [C3]);
for (const id of terceros) {
  await db0.query(
    `INSERT INTO llx_societe_extrafields (fk_object, sync_ecommerce) VALUES (?, 1)
     ON DUPLICATE KEY UPDATE sync_ecommerce = 1`,
    [id],
  );
}
for (const id of contactos) {
  await db0.query(
    `INSERT INTO llx_socpeople_extrafields (fk_object, sync_ecommerce) VALUES (?, 1)
     ON DUPLICATE KEY UPDATE sync_ecommerce = 1`,
    [id],
  );
}
const encolar = async (elemento: string, id: number, minutos = -1) =>
  db0.query(
    `INSERT INTO llx_integrosecommerce_customer (element, fk_object, pending, date_change)
     VALUES (?, ?, 1, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE))
     ON DUPLICATE KEY UPDATE pending = 1, error_type = NULL,
       date_change = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)`,
    [elemento, id, minutos, minutos],
  );
for (const id of [S1, S2, S3, S4, S5]) await encolar('societe', id);
await encolar('contact', C1);
await encolar('contact', C2, 10); // se volvió a marcar mientras se enviaba
await encolar('contact', C3);

// ── Promociones (descuento porcentual) ──
const promocion = async (codigo: string, estado: number, fin: string | null) => {
  const [r] = (await db0.query(
    `INSERT INTO llx_integros_promociones (description, entity, status, code, discount_type,
       date_start, date_end, product_number, applies_to, selected_suppliers, selected_customers,
       purchasing_customers, product_count, applied_discounts, discount)
     VALUES (?, 1, ?, ?, 1, '2026-12-01 00:00:00', ?, 0, 0, 0, 0, 0, 0, 0, 12.5)`,
    [`Promo ${codigo}`, estado, codigo, fin],
  )) as unknown as [{ insertId: number }];
  return r.insertId;
};
const conProductos = async (id: number) =>
  db0.query(
    `INSERT INTO llx_integros_promociones_products (fk_prom, fk_product) VALUES (?, 5374), (?, 6317)`,
    [id, id],
  );
const PA = await promocion('CMP-A', 2, '2027-12-31 00:00:00'); // nueva: se crea
await conProductos(PA);
const PB = await promocion('CMP-B', 2, null); // sin productos: error
const PD = await promocion('CMP-D', 2, null); // falló antes y se corrigió
await conProductos(PD);
const PE = await promocion('CMP-E', 1, null); // estaba en la tienda y se desactivó: se pausa
await conProductos(PE);
// Termina hoy (hora local): CURDATE() de la base es UTC.
const hoyLocal = new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const utcOtroDia = new Date().toISOString().slice(0, 10) !== hoyLocal;
const PH = await promocion('CMP-H', 2, `${hoyLocal} 12:00:00`);
await conProductos(PH);
await db0.query(
  `INSERT INTO llx_integrosecommerce_promotion (fk_prom, store_id, external_id, date_sync,
     last_action, last_error, date_error, tms)
   VALUES (?, NULL, NULL, NULL, NULL, 'La promoción no tiene productos.',
           DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY), DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY)),
          (?, 55, ?, DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY), 'creado', NULL, NULL,
           DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY))`,
  [PD, PE, `PROM-${PE}`],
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
existentes.push([`SOC-${S2}`, 'dos@ejemplo.co', 7002], [`PROM-${PE}`, `PROM-${PE}`, 55]);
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
      FALLA_CORREO: 'falla@ejemplo.co',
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
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, [
  'sql/2026-12-11_tienda-envio-promociones.sql',
]);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const clientesErp = new EnvioClientesTiendaService(
  new EnvioClientesTiendaRepositorio(dbErp),
  new ClienteTienda(),
);
const conexionE = { url: `http://127.0.0.1:${PUERTO_E}`, clave: 'i365_comparador' };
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
  clientesErp,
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
const peticiones = (archivo: string, prefijoRuta = '/productos') =>
  existsSync(archivo)
    ? readFileSync(archivo, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { ruta: string; consulta: string; cuerpo: unknown })
        .filter((x) => x.ruta.startsWith(prefijoRuta))
    : [];
/** Las peticiones de un externalId (en el cuerpo, la consulta o la ruta). */
const de = (ps: ReturnType<typeof peticiones>, ext: string) =>
  ps.filter(
    (x) =>
      JSON.stringify(x).includes(`"${ext}"`) ||
      x.consulta.includes(`=${ext}`) ||
      x.ruta.endsWith(`/${ext}`),
  );
const sin = (ps: ReturnType<typeof peticiones>, exts: string[]) =>
  ps.filter((x) => !exts.some((e) => de([x], e).length > 0));
const colaClientes = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT element, fk_object, pending, store_id, external_id, last_action, last_error, error_type,
              date_sync IS NOT NULL AS enviado, date_error IS NOT NULL AS con_error
         FROM llx_integrosecommerce_customer ORDER BY element, fk_object`,
    )
  ).map((f) => Object.values(f));
const colaPromociones = async (d: Pool, excluir: number[] = []) =>
  (
    await q(
      d,
      `SELECT fk_prom, store_id, external_id, last_action, last_error,
              date_sync IS NOT NULL AS enviada, date_error IS NOT NULL AS con_error
         FROM llx_integrosecommerce_promotion ORDER BY fk_prom`,
    )
  )
    .filter((f) => !excluir.includes(Number(f.fk_prom)))
    .map((f) => Object.values(f));
const filaPromocion = async (d: Pool, id: number) =>
  (
    await q(
      d,
      `SELECT store_id, last_action, last_error FROM llx_integrosecommerce_promotion WHERE fk_prom = ?`,
      [id],
    )
  ).map((f) => Object.values(f));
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
comparar('última ejecución', await ultima(dbP), await ultima(dbE));
const cp = peticiones(REG_P, '/clientes');
const ce = peticiones(REG_E, '/clientes');
comparar('peticiones a /clientes', cp, ce);
comparar(
  'cola de clientes (sin el contacto que se volvió a marcar)',
  (await colaClientes(dbP)).filter((f) => !(f[0] === 'contact' && f[1] === C2)),
  (await colaClientes(dbE)).filter((f) => !(f[0] === 'contact' && f[1] === C2)),
);
const pendienteC2 = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT pending FROM llx_integrosecommerce_customer WHERE element = 'contact' AND fk_object = ?`,
      [C2],
    )
  )[0]?.pending;
comparar(
  'contacto marcado de nuevo durante el envío',
  await pendienteC2(dbP),
  await pendienteC2(dbE),
  'el ERP clásico lo dejaba como enviado y ese cambio no llegaba a la tienda; erp-node lo deja pendiente',
);
const prp = peticiones(REG_P, '/promociones');
const pre = peticiones(REG_E, '/promociones');
const raras = [`PROM-${PD}`, `PROM-${PH}`];
comparar('peticiones a /promociones', sin(prp, raras), sin(pre, raras));
comparar(
  'cola de promociones',
  await colaPromociones(dbP, [PD, PH]),
  await colaPromociones(dbE, [PD, PH]),
);
comparar(
  'promoción que falló y se corrigió',
  [de(prp, `PROM-${PD}`), await filaPromocion(dbP, PD)],
  [de(pre, `PROM-${PD}`), await filaPromocion(dbE, PD)],
  'el ERP clásico no la volvía a enviar aunque se corrigiera; erp-node la envía',
);
comparar(
  'promoción que termina hoy (hora local)',
  [de(prp, `PROM-${PH}`), await filaPromocion(dbP, PH)],
  [de(pre, `PROM-${PH}`), await filaPromocion(dbE, PH)],
  utcOtroDia
    ? 'en la noche CURDATE() (UTC) ya es mañana y el ERP clásico no la enviaba; erp-node usa la fecha local'
    : undefined,
);

console.log('\n2. Sincronizar un producto, reenviando imágenes');
writeFileSync(REG_P, '');
writeFileSync(REG_E, '');
const a2 = php({ funcion: 'productos', ids: [6874], forzar: true });
const b2 = await servicio.enviarProductos([6874], true);
comparar('resumen', resumen(a2.resumen), resumen(b2 as never));
comparar('peticiones', peticiones(REG_P), peticiones(REG_E));
comparar('cola', await cola(dbP), await cola(dbE));

console.log('\n3. Envíos manuales de clientes y promociones');
writeFileSync(REG_P, '');
writeFileSync(REG_E, '');
const a3 = php({ funcion: 'cliente', elemento: 'societe', id: S1 });
const b3 = await clientesErp.enviarCliente(conexionE, 'societe', S1, false);
comparar('tercero ya enviado (actualizado)', a3.resumen, b3);
const a4 = php({ funcion: 'cliente', elemento: 'societe', id: S6 });
const b4 = await clientesErp.enviarCliente(conexionE, 'societe', S6, false);
comparar(
  'tercero inactivo',
  [a4.resumen, peticiones(REG_P, '/clientes').length],
  [b4, peticiones(REG_E, '/clientes').length],
  'el ERP clásico enviaba el tercero inactivo; erp-node lo omite',
);
writeFileSync(REG_P, '');
writeFileSync(REG_E, '');
const a5 = php({ funcion: 'promociones', ids: [PA, PB] });
const b5 = [
  await clientesErp.enviarPromocion(conexionE, PA),
  await clientesErp.enviarPromocion(conexionE, PB),
];
comparar('enviar promociones elegidas', Object.values(a5.resumen), b5);
comparar('peticiones', peticiones(REG_P, '/promociones'), peticiones(REG_E, '/promociones'));
const a6 = php({ funcion: 'borrar', id: PA });
const b6 = await clientesErp.borrarPromocion(conexionE, PA);
comparar('borrar de la tienda', a6.resumen, b6);
const a7 = php({ funcion: 'borrar', id: PA });
const b7 = await clientesErp.borrarPromocion(conexionE, PA);
comparar('borrar una que ya no está (404)', a7.resumen, b7);
comparar(
  'cola de promociones (sin las de la sección 1 ya esperadas ni la borrada)',
  await colaPromociones(dbP, [PD, PH, PA]),
  await colaPromociones(dbE, [PD, PH, PA]),
);
comparar(
  'promoción borrada de la tienda',
  await filaPromocion(dbP, PA),
  await filaPromocion(dbE, PA),
  'el ERP clásico quitaba la fila y el envío automático la volvía a subir; erp-node la deja como «borrado»',
);
const pendienteBorrada = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT COUNT(*) AS n FROM llx_integros_promociones pr
         LEFT JOIN llx_integrosecommerce_promotion s ON s.fk_prom = pr.rowid
        WHERE pr.rowid = ? AND ((s.rowid IS NULL AND pr.status = 2) OR (s.rowid IS NOT NULL AND pr.tms > s.tms))`,
      [PA],
    )
  )[0]?.n;
comparar('la borrada ya no queda pendiente de envío', 0, Number(await pendienteBorrada(dbE)));
comparar(
  'cola de clientes',
  await colaClientes(dbP),
  await colaClientes(dbE),
  'el contacto marcado durante el envío y el tercero inactivo',
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
