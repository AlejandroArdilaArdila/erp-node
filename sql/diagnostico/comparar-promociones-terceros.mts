/**
 * Comparador de los clientes, proveedores y categorías de una promoción (pasos 2 y 3 de integros):
 * integros (PHP, php/promociones-terceros-copia.php, una operación por proceso como una petición
 * real) contra erp-node (PromocionesTercerosService), cada uno en su COPIA de mercaboy con la misma
 * secuencia y los mismos datos sembrados (mercaboy casi no tiene clientes y ningún precio de
 * proveedor).
 *
 * Fase A: operaciones que deben quedar iguales; se comparan las respuestas y el estado completo
 * (terceros y categorías elegidos, productos del paso 4, auditoría de terceros, de productos y
 * global). Fase B: las correcciones a propósito (docs/promociones.md, etapa 4), cada una con lo que
 * hace integros y lo que hace erp-node.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-promociones-terceros.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { PromocionesWebRepositorio } =
  await import('../../libs/domain/src/productos/promociones-web.repositorio.js');
const { PromocionesEstadoRepositorio } =
  await import('../../libs/domain/src/productos/promociones-estado.repositorio.js');
const { PromocionesEstadoService } =
  await import('../../libs/domain/src/productos/promociones-estado.service.js');
const { PromocionesAuditoriaRepositorio } =
  await import('../../libs/domain/src/productos/promociones-auditoria.repositorio.js');
const { PromocionesAuditoriaService } =
  await import('../../libs/domain/src/productos/promociones-auditoria.service.js');
const { PromocionesProductosRepositorio } =
  await import('../../libs/domain/src/productos/promociones-productos.repositorio.js');
const { PromocionesTercerosRepositorio } =
  await import('../../libs/domain/src/productos/promociones-terceros.repositorio.js');
const { PromocionesTercerosService } =
  await import('../../libs/domain/src/productos/promociones-terceros.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { VentasProductosRepositorio } =
  await import('../../libs/domain/src/facturacion/ventas-productos.repositorio.js');
const { VentasProductosService } =
  await import('../../libs/domain/src/facturacion/ventas-productos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_promoter_php';
const COPIA_ERP = 'mercaboy_prueba_promoter_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-promoter');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (s: string) => execFileSync('mysql', [...mysqlArgs, '-e', s], { env: mysqlEnv });

rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `promoter-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  mysql(
    `DROP DATABASE IF EXISTS ${copia}; CREATE DATABASE ${copia} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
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
const ambas = async (s: string, p: unknown[] = []) => {
  let id = 0;
  for (const db of [dbPhp, dbErpPool]) {
    const [r] = (await db.query(s, p)) as unknown as [{ insertId: number }];
    id = r.insertId;
  }
  return id;
};

// ---------------------------------------------------------------- datos sembrados (iguales)
const maximo = async (tabla: string) =>
  Number((await q(dbPhp, `SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_${tabla}`))[0]!.m ?? 0);
const desdeGlobal = await maximo('integros_auditoria_cambios');
const desdeTer = await maximo('integros_promociones_terceros_audit');
const desdeProd = await maximo('integros_promociones_products_audit');

const tercero = (nom: string, client: number, fournisseur: number, siren: string) =>
  ambas(
    `INSERT INTO llx_societe (nom, entity, client, fournisseur, siren, status, datec)
     VALUES (?, 1, ?, ?, ?, 1, NOW())`,
    [nom, client, fournisseur, siren],
  );
const C1 = await tercero('BANCO TERCERO Uno', 1, 0, '9001');
const C2 = await tercero('BANCO TERCERO Dos', 1, 0, '9002');
const C3 = await tercero('BANCO TERCERO Tres', 2, 0, '9003');
const C4 = await tercero('BANCO AMBOS Cliente y potencial', 3, 0, '9004');
const P1 = await tercero('BANCO PROVEEDOR Uno', 0, 1, '8001');
const P2 = await tercero('BANCO PROVEEDOR Dos', 0, 1, '8002');
const categoria = (label: string, type: number) =>
  ambas(
    'INSERT INTO llx_categorie (entity, fk_parent, label, type, visible) VALUES (1, 0, ?, ?, 1)',
    [label, type],
  );
const CC = await categoria('Banco clientes', 2);
const CP = await categoria('Banco proveedores', 1);
const productos = (
  await q(
    dbPhp,
    `SELECT rowid AS id FROM llx_product
     WHERE rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products)
     ORDER BY rowid LIMIT 4`,
  )
).map((r) => Number(r.id));
const [A, B, C, D] = productos as [number, number, number, number];
// A: solo P1 · B: P1 y P2 · C: solo P2 · D: solo P1 (en otra promoción)
for (const [prod, soc] of [
  [A, P1],
  [B, P1],
  [B, P2],
  [C, P2],
  [D, P1],
] as const) {
  await ambas(
    `INSERT INTO llx_product_fournisseur_price (entity, datec, fk_product, fk_soc, ref_fourn, price,
       quantity, unitprice, tva_tx) VALUES (1, NOW(), ?, ?, ?, 1000, 1, 1000, 0)`,
    [prod, soc, `BANCO-${prod}-${soc}`],
  );
}
const promo = (clave: string, status: number, tipo: number, aplica: number, proveedores: number) =>
  ambas(
    `INSERT INTO llx_integros_promociones (description, entity, status, code, discount_type,
       product_number, applies_to, selected_suppliers, selected_customers, purchasing_customers,
       product_count, applied_discounts, date_start, date_end, discount_type_promotion, discount, priority)
     VALUES (?, 1, ?, ?, ?, 0, ?, ?, 0, 0, 0, 0, NOW(), NOW() + INTERVAL 30 DAY, 1, 10, 1)`,
    [`Banco terceros ${clave}`, status, `PMTER-${clave}`, tipo, aplica, proveedores],
  );
const ids = {
  ELE: await promo('ELE', 1, 1, 3, 3), // clientes y proveedores elegidos
  CAT: await promo('CAT', 3, 1, 2, 2), // categorías, suspendida
  T4: await promo('T4', 1, 4, 3, 1), // especial: avisa a los POS
  ACT: await promo('ACT', 2, 1, 3, 3), // activa
  OTRA: await promo('OTRA', 1, 1, 1, 3), // otra con P1 elegido y el producto D
};
for (const p of [A, B, C])
  await ambas('INSERT INTO llx_integros_promociones_products (fk_prom, fk_product) VALUES (?, ?)', [
    ids.ELE,
    p,
  ]);
await ambas('INSERT INTO llx_integros_promociones_products (fk_prom, fk_product) VALUES (?, ?)', [
  ids.OTRA,
  D,
]);
await ambas('INSERT INTO llx_integros_promociones_suppliers (fk_prom, fk_soc) VALUES (?, ?)', [
  ids.OTRA,
  P1,
]);

// ---------------------------------------------------------------- operaciones
interface Op {
  nombre: string;
  promo: keyof typeof ids;
  cual: 'clientes' | 'proveedores';
  /** terceros: ids o busqueda; categorias: ids. */
  que: 'terceros' | 'categorias';
  accion: 'agregar' | 'quitar';
  ids?: number[];
  busqueda?: string;
  esperada?: string;
}
const FASE_A: Op[] = [
  {
    nombre: 'agregar C1',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'agregar',
    ids: [C1],
  },
  {
    nombre: 'agregar C1 otra vez',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'agregar',
    ids: [C1],
  },
  {
    nombre: 'agregar C2',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'agregar',
    ids: [C2],
  },
  {
    nombre: 'quitar C1',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'quitar',
    ids: [C1],
  },
  {
    nombre: 'quitar C1 otra vez',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'quitar',
    ids: [C1],
  },
  {
    nombre: 'agregar todos "BANCO TERCERO"',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'agregar',
    busqueda: 'BANCO TERCERO',
  },
  {
    nombre: 'quitar todos "TERCERO D"',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'quitar',
    busqueda: 'TERCERO D',
  },
  {
    nombre: 'agregar P1',
    promo: 'ELE',
    cual: 'proveedores',
    que: 'terceros',
    accion: 'agregar',
    ids: [P1],
  },
  {
    nombre: 'agregar P2',
    promo: 'ELE',
    cual: 'proveedores',
    que: 'terceros',
    accion: 'agregar',
    ids: [P2],
  },
  {
    nombre: 'agregar categoría de clientes',
    promo: 'CAT',
    cual: 'clientes',
    que: 'categorias',
    accion: 'agregar',
    ids: [CC],
  },
  {
    nombre: 'agregar la misma categoría',
    promo: 'CAT',
    cual: 'clientes',
    que: 'categorias',
    accion: 'agregar',
    ids: [CC],
  },
  {
    nombre: 'agregar categoría de proveedores',
    promo: 'CAT',
    cual: 'proveedores',
    que: 'categorias',
    accion: 'agregar',
    ids: [CP],
  },
  {
    nombre: 'quitar categoría de clientes',
    promo: 'CAT',
    cual: 'clientes',
    que: 'categorias',
    accion: 'quitar',
    ids: [CC],
  },
  {
    nombre: 'agregar C3 a la especial (tipo 4)',
    promo: 'T4',
    cual: 'clientes',
    que: 'terceros',
    accion: 'agregar',
    ids: [C3],
  },
];
const FASE_B: Op[] = [
  {
    nombre: 'quitar P1 (surte A y B; B también lo surte P2)',
    promo: 'ELE',
    cual: 'proveedores',
    que: 'terceros',
    accion: 'quitar',
    ids: [P1],
    esperada:
      'integros borra todos los productos de todas las promociones con P1 (A, B y C de esta y D de OTRA); erp-node solo A',
  },
  {
    nombre: 'agregar todos "BANCO AMBOS" (cliente y potencial)',
    promo: 'ELE',
    cual: 'clientes',
    que: 'terceros',
    accion: 'agregar',
    busqueda: 'BANCO AMBOS',
    esperada: 'integros deja por fuera client = 3; erp-node lo agrega',
  },
  {
    nombre: 'agregar C2 a una activa',
    promo: 'ACT',
    cual: 'clientes',
    que: 'terceros',
    accion: 'agregar',
    ids: [C2],
    esperada: 'integros cambia una activa; erp-node pide suspenderla',
  },
  {
    nombre: 'agregar categoría a una de clientes elegidos',
    promo: 'ELE',
    cual: 'clientes',
    que: 'categorias',
    accion: 'agregar',
    ids: [CC],
    esperada: 'integros la guarda aunque no aplica; erp-node la rechaza',
  },
];

// ---------------------------------------------------------------- integros y erp-node
const php = (o: Op) => {
  const idPromo = ids[o.promo];
  const isCustomer = o.cual === 'clientes' ? 1 : 0;
  const llamadas: Array<Record<string, unknown>> = [];
  if (o.que === 'categorias') {
    for (const x of o.ids ?? [])
      llamadas.push({
        ruta: 'procesarCategorias',
        post: {
          action: o.accion === 'agregar' ? 'add' : 'remove',
          isCustomer,
          idPromo,
          idCategoria: x,
        },
      });
  } else if (o.busqueda !== undefined) {
    llamadas.push({
      ruta: 'procesarClientesPromo',
      post: {
        accion: o.accion === 'agregar' ? 'addAll' : 'removeAll',
        isCustomer,
        idPromo,
        sfWhere: JSON.stringify([{ field: 'nombre', operator: 'contains', value: o.busqueda }]),
      },
    });
  } else {
    for (const x of o.ids ?? [])
      llamadas.push({
        ruta: 'procesarClientesPromo',
        post: {
          accion: o.accion === 'agregar' ? 'add' : 'remove',
          isCustomer,
          idPromo,
          idCliente: x,
        },
      });
  }
  const msgs: string[] = [];
  for (const l of llamadas) {
    const r = spawnSync('php83', ['sql/diagnostico/php/promociones-terceros-copia.php'], {
      env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS, OPERACION: JSON.stringify(l) },
      maxBuffer: 16 * 1024 * 1024,
    });
    if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
    const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
      status: number;
      msg: string;
    };
    msgs.push(`${s.status}:${s.msg}`);
  }
  return msgs.join(' | ');
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp));
const transacciones = new TransaccionesLegado(dbErp, dbErpPool as never);
const auditoriaGlobal = new PromocionesAuditoriaService(
  new PromocionesAuditoriaRepositorio(),
  constantes,
);
const avisosPos: unknown[] = [];
const estadoSrv = new PromocionesEstadoService(
  new PromocionesEstadoRepositorio(dbErp),
  new PromocionesWebRepositorio(dbErp),
  new VentasProductosService(new VentasProductosRepositorio(dbErp)),
  transacciones,
  { avisar: (a: unknown) => avisosPos.push(a) } as never,
  new Reloj(),
  auditoriaGlobal,
);
const servicio = new PromocionesTercerosService(
  new PromocionesTercerosRepositorio(dbErp),
  new PromocionesProductosRepositorio(dbErp),
  transacciones,
  auditoriaGlobal,
  estadoSrv,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp = async (o: Op): Promise<string> => {
  try {
    const cuerpo =
      o.busqueda !== undefined
        ? { accion: o.accion, busqueda: o.busqueda }
        : { accion: o.accion, ids: o.ids };
    const r =
      o.que === 'categorias'
        ? await servicio.cambiarCategorias(admin, ids[o.promo], o.cual, cuerpo)
        : await servicio.terceros(admin, ids[o.promo], o.cual, cuerpo);
    return `aceptada (${r.cambios} cambios${r.productosRetirados ? `, ${r.productosRetirados} productos retirados` : ''})`;
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

// ---------------------------------------------------------------- estado
const promos = Object.values(ids).join(',');
const estado = async (db: ReturnType<typeof pool>) => ({
  clientes: await q(
    db,
    `SELECT fk_prom, fk_soc FROM llx_integros_promociones_customers WHERE fk_prom IN (${promos}) ORDER BY fk_prom, fk_soc`,
  ),
  proveedores: await q(
    db,
    `SELECT fk_prom, fk_soc FROM llx_integros_promociones_suppliers WHERE fk_prom IN (${promos}) ORDER BY fk_prom, fk_soc`,
  ),
  catClientes: await q(
    db,
    `SELECT fk_prom, fk_category FROM llx_integros_promociones_categories WHERE fk_prom IN (${promos}) ORDER BY fk_prom, fk_category`,
  ),
  catProveedores: await q(
    db,
    `SELECT fk_prom, fk_category FROM llx_integros_promociones_categories_suppliers WHERE fk_prom IN (${promos}) ORDER BY fk_prom, fk_category`,
  ),
  paso4: await q(
    db,
    `SELECT fk_prom, fk_product FROM llx_integros_promociones_products WHERE fk_prom IN (${promos}) ORDER BY fk_prom, fk_product`,
  ),
  auditoriaTerceros: await q(
    db,
    `SELECT fk_prom, tipo, fk_elemento, accion, detalle, fk_user FROM llx_integros_promociones_terceros_audit WHERE rowid > ? ORDER BY rowid`,
    [desdeTer],
  ),
  auditoriaProductos: await q(
    db,
    `SELECT fk_prom, fk_product, accion, campo, valor_anterior, valor_nuevo, fk_user FROM llx_integros_promociones_products_audit WHERE rowid > ? ORDER BY rowid`,
    [desdeProd],
  ),
  global: (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios
       FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
      [desdeGlobal],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
});

let diferencias = 0;
const comparar = (nombre: string, a: unknown, b: unknown) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) console.log(`  igual      ${nombre} (${Array.isArray(a) ? a.length : 1})`);
  else {
    diferencias++;
    console.log(`  DIFERENCIA ${nombre}\n    PHP ${ja}\n    ERP ${jb}`);
  }
};

console.log('=== Fase A: iguales');
for (const o of FASE_A) {
  const p = php(o);
  const e = await erp(o);
  const okPhp = p.split(' | ').every((x) => x.startsWith('1:'));
  const okErp = e.startsWith('aceptada');
  if (okPhp !== okErp) diferencias++;
  console.log(
    `  ${okPhp === okErp ? 'igual     ' : 'DIFERENCIA'} ${o.nombre}: PHP ${p} · ERP ${e}`,
  );
}
const aPhp = await estado(dbPhp);
const aErp = await estado(dbErpPool);
for (const k of Object.keys(aPhp) as Array<keyof typeof aPhp>) comparar(k, aPhp[k], aErp[k]);

console.log('\n=== Fase B: correcciones (ESPERADAS)');
for (const o of FASE_B) {
  const antesPhp = await estado(dbPhp);
  const antesErp = await estado(dbErpPool);
  const p = php(o);
  const e = await erp(o);
  const despuesPhp = await estado(dbPhp);
  const despuesErp = await estado(dbErpPool);
  const cambio = (a: Filas, b: Filas) => ({
    salen: a.filter((x) => !b.some((y) => JSON.stringify(y) === JSON.stringify(x))).length,
    entran: b.filter((x) => !a.some((y) => JSON.stringify(y) === JSON.stringify(x))).length,
  });
  const resumen = (a: typeof antesPhp, b: typeof antesPhp) =>
    (['clientes', 'proveedores', 'catClientes', 'paso4'] as const)
      .map((k) => {
        const c = cambio(a[k], b[k]);
        return c.salen || c.entran ? `${k} -${c.salen}+${c.entran}` : '';
      })
      .filter(Boolean)
      .join(', ') || 'sin cambios';
  console.log(
    `  ESPERADA   ${o.nombre}\n    PHP ${p} → ${resumen(antesPhp, despuesPhp)}\n    ERP ${e} → ${resumen(antesErp, despuesErp)}\n    ${o.esperada}`,
  );
}
const otraPhp = await q(
  dbPhp,
  'SELECT COUNT(*) AS n FROM llx_integros_promociones_products WHERE fk_prom = ?',
  [ids.OTRA],
);
const otraErp = await q(
  dbErpPool,
  'SELECT COUNT(*) AS n FROM llx_integros_promociones_products WHERE fk_prom = ?',
  [ids.OTRA],
);
console.log(
  `\n  productos de OTRA (no se tocó): PHP ${String(otraPhp[0]?.n)} · ERP ${String(otraErp[0]?.n)}`,
);
console.log(`  avisos a los POS (erp-node): ${avisosPos.length}`);

await dbPhp.end();
await dbErpPool.end();
console.log(
  diferencias === 0 ? '\nCero diferencias en la fase A.' : `\n${diferencias} diferencias.`,
);
process.exit(diferencias === 0 ? 0 : 1);
