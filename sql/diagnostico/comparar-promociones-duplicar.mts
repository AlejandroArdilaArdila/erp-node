/**
 * Comparador de duplicar una promoción: integros (duplicarPromocion, php/promociones-parametros-copia.php
 * con op "duplicar", una por proceso) contra erp-node (PromocionesParametrosService.duplicar), cada
 * uno en su COPIA de mercaboy con las mismas promociones sembradas.
 *
 * Fase A: una promoción sin nada de lo que integros copia mal (comercial 10 % con clientes,
 * proveedores, categorías y productos): la copia debe quedar igual (columnas, código, historial,
 * terceros, productos y auditoría global). Fase B: las correcciones (docs/promociones.md): regalos con
 * cantidad, tope de regalo, almacenes, paso 5 con mínimo y pack, descuento con decimales.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-promociones-duplicar.mts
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
const { PromocionesParametrosRepositorio } =
  await import('../../libs/domain/src/productos/promociones-parametros.repositorio.js');
const { PromocionesParametrosService } =
  await import('../../libs/domain/src/productos/promociones-parametros.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { VentasProductosRepositorio } =
  await import('../../libs/domain/src/facturacion/ventas-productos.repositorio.js');
const { VentasProductosService } =
  await import('../../libs/domain/src/facturacion/ventas-productos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_promodup_php';
const COPIA_ERP = 'mercaboy_prueba_promodup_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-promodup');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (s: string) => execFileSync('mysql', [...mysqlArgs, '-e', s], { env: mysqlEnv });

rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `promodup-${process.pid}.sql`);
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
const desdeGlobal = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);
const productos = (
  await q(
    dbPhp,
    `SELECT rowid AS id FROM llx_product
     WHERE rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products)
       AND rowid NOT IN (SELECT fk_product FROM llx_integros_promociones_products_descuento)
     ORDER BY rowid LIMIT 5`,
  )
).map((r) => Number(r.id));
const [A, B, C, D, E] = productos as [number, number, number, number, number];
const clientes = (
  await q(
    dbPhp,
    'SELECT rowid AS id FROM llx_societe WHERE client IN (1, 2, 3) ORDER BY rowid LIMIT 2',
  )
).map((r) => Number(r.id));
const bodega = Number(
  (
    await q(
      dbPhp,
      'SELECT rowid AS id FROM llx_entrepot WHERE fk_parent IS NULL OR fk_parent = 0 LIMIT 1',
    )
  )[0]!.id,
);
const categoria = (label: string, type: number) =>
  ambas(
    'INSERT INTO llx_categorie (entity, fk_parent, label, type, visible) VALUES (1, 0, ?, ?, 1)',
    [label, type],
  );
const CC = await categoria('Banco duplicar clientes', 2);
const CP = await categoria('Banco duplicar proveedores', 1);
const promo = (clave: string, valores: Record<string, unknown>) => {
  const v = {
    description: `Banco duplicar ${clave}`,
    entity: 1,
    status: 4,
    code: `PMDUP-${clave}`,
    discount_type: 1,
    product_number: 0,
    applies_to: 1,
    selected_suppliers: 1,
    selected_customers: 0,
    purchasing_customers: 0,
    product_count: 0,
    applied_discounts: 0,
    date_start: '2026-10-01 08:00:00',
    date_end: '2026-10-31 20:00:00',
    discount_type_promotion: 1,
    discount: 10,
    priority: '2',
    validate_cost: 1,
    discount_with_tax: 1,
    applies_to_almacenes: 1,
    price_levels: '1,2',
    all_price_levels: 0,
    receipt_message: 'Mensaje de la tirilla',
    ...valores,
  };
  const c = Object.keys(v);
  return ambas(
    `INSERT INTO llx_integros_promociones (${c.join(', ')}) VALUES (${c.map(() => '?').join(', ')})`,
    Object.values(v),
  );
};
// Fase A: comercial 10 % con clientes elegidos, categoría de proveedores y productos.
const A_ID = await promo('A', { applies_to: 3, selected_suppliers: 2 });
for (const c of clientes)
  await ambas('INSERT INTO llx_integros_promociones_customers (fk_prom, fk_soc) VALUES (?, ?)', [
    A_ID,
    c,
  ]);
await ambas(
  'INSERT INTO llx_integros_promociones_categories_suppliers (fk_prom, fk_category) VALUES (?, ?)',
  [A_ID, CP],
);
for (const p of [A, B])
  await ambas('INSERT INTO llx_integros_promociones_products (fk_prom, fk_product) VALUES (?, ?)', [
    A_ID,
    p,
  ]);
// Fase B: compra X lleva Y con regalo x3 y tope; almacén; categoría de clientes.
const R_ID = await promo('R', {
  discount_type: 3,
  discount_type_promotion: null,
  discount: 0,
  applies_to: 2,
  applies_to_almacenes: 2,
});
await ambas(
  'INSERT INTO llx_integros_promociones_categories (fk_prom, fk_category) VALUES (?, ?)',
  [R_ID, CC],
);
await ambas('INSERT INTO llx_integros_promociones_almacenes (fk_prom, fk_entrepot) VALUES (?, ?)', [
  R_ID,
  bodega,
]);
const pp = await ambas(
  'INSERT INTO llx_integros_promociones_products (fk_prom, fk_product, cantidad_compra, cantidad_regalo, cantidad_maxima_regalo) VALUES (?, ?, 2, 1, 5)',
  [R_ID, C],
);
// El rowid de la fila del paso 4 es el mismo en las dos copias (mismo volcado y mismas inserciones).
await ambas(
  'INSERT INTO llx_integros_promociones_products_regalos (fk_pp, fk_product, cantidad_regalo) VALUES (?, ?, 3)',
  [pp, D],
);
// Fase B: especial (tipo 4) con paso 5 con mínimo y pack.
const T4_ID = await promo('T4', { discount_type: 4, min_purchase_value: 30000 });
await ambas(
  'INSERT INTO llx_integros_promociones_products_descuento (fk_prom, fk_product, tipo_descuento, descuento, cantidad_maxima, cantidad_minima, aplica_pack) VALUES (?, ?, 1, 5, 2, 6, 1)',
  [T4_ID, E],
);
// Fase B: siguiente unidad con descuento decimal.
const DEC_ID = await promo('DEC', { discount_type: 2, buy_quantity: 2, discount: 12.5 });

// ---------------------------------------------------------------- duplicar en los dos
const INICIO = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 2);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
})();
const inicio = `${INICIO} 08:00`;
const fin = `${INICIO.slice(0, 8)}28 20:00`.replace(/-(\d\d)-28/, (m) => m);
const finSeguro = new Date(`${INICIO}T08:00`).getDate() >= 27 ? `${INICIO} 22:00` : fin;

const php = (id: number) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/promociones-parametros-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS,
      OPERACION: JSON.stringify({ op: 'duplicar', id, inicio, fin: finSeguro }),
    },
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    status: number;
    msg: string;
    idPromo: number;
  };
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp));
const transacciones = new TransaccionesLegado(dbErp, dbErpPool as never);
const auditoriaGlobal = new PromocionesAuditoriaService(
  new PromocionesAuditoriaRepositorio(),
  constantes,
);
const estadoSrv = new PromocionesEstadoService(
  new PromocionesEstadoRepositorio(dbErp),
  new PromocionesWebRepositorio(dbErp),
  new VentasProductosService(new VentasProductosRepositorio(dbErp)),
  transacciones,
  { avisar: () => undefined } as never,
  new Reloj(),
  auditoriaGlobal,
);
const parametros = new PromocionesParametrosService(
  new PromocionesParametrosRepositorio(dbErp),
  transacciones,
  constantes,
  new AlmacenesService(new AlmacenesRepositorio(dbErp)),
  auditoriaGlobal,
  estadoSrv,
  new Reloj(),
);
const [u] = await q(dbErpPool, 'SELECT login, firstname, lastname FROM llx_user WHERE rowid = 1');
const nombre =
  [u!.firstname, u!.lastname].filter((x) => x && x !== '0').join(' ') || String(u!.login);
const admin = { id: 1, login: String(u!.login), nombre, admin: true, entity: 1 };

const COLUMNAS = `description, status, code, discount_type, priority, date_start, date_end, applies_to,
  selected_suppliers, applies_to_almacenes, buy_quantity, discount_type_promotion, discount,
  min_purchase_value, min_product_qty, max_product_qty, only_promotion, all_price_levels, price_levels,
  discount_not_in_min, validate_cost, discount_with_tax, receipt_message`;
const copia = async (db: ReturnType<typeof pool>, id: number) => ({
  promocion: await q(db, `SELECT ${COLUMNAS} FROM llx_integros_promociones WHERE rowid = ?`, [id]),
  historial: (
    JSON.parse(
      String(
        (await q(db, 'SELECT auditoria FROM llx_integros_promociones WHERE rowid = ?', [id]))[0]
          ?.auditoria ?? '[]',
      ),
    ) as Array<Record<string, unknown>>
  ).map(({ fecha: _f, ...resto }) => resto),
  clientes: await q(
    db,
    'SELECT fk_soc FROM llx_integros_promociones_customers WHERE fk_prom = ? ORDER BY fk_soc',
    [id],
  ),
  proveedores: await q(
    db,
    'SELECT fk_soc FROM llx_integros_promociones_suppliers WHERE fk_prom = ? ORDER BY fk_soc',
    [id],
  ),
  catClientes: await q(
    db,
    'SELECT fk_category FROM llx_integros_promociones_categories WHERE fk_prom = ? ORDER BY fk_category',
    [id],
  ),
  catProveedores: await q(
    db,
    'SELECT fk_category FROM llx_integros_promociones_categories_suppliers WHERE fk_prom = ? ORDER BY fk_category',
    [id],
  ),
  almacenes: await q(
    db,
    'SELECT fk_entrepot FROM llx_integros_promociones_almacenes WHERE fk_prom = ? ORDER BY fk_entrepot',
    [id],
  ),
  paso4: await q(
    db,
    `SELECT pp.fk_product, pp.cantidad_compra, pp.cantidad_regalo, pp.cantidad_maxima_regalo, pp.regalo_activo, pp.descuento,
       (SELECT GROUP_CONCAT(CONCAT(r.fk_product, 'x', COALESCE(r.cantidad_regalo, 'NULL')) ORDER BY r.fk_product)
          FROM llx_integros_promociones_products_regalos r WHERE r.fk_pp = pp.rowid) AS regalos
     FROM llx_integros_promociones_products pp WHERE pp.fk_prom = ? ORDER BY pp.fk_product`,
    [id],
  ),
  paso5: await q(
    db,
    'SELECT fk_product, tipo_descuento, descuento, cantidad_maxima, cantidad_minima, aplica_pack FROM llx_integros_promociones_products_descuento WHERE fk_prom = ? ORDER BY fk_product',
    [id],
  ),
});
const global = async (db: ReturnType<typeof pool>) =>
  (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeGlobal],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown }));

let diferencias = 0;
const diferentes = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

for (const [fase, clave, id] of [
  ['A', 'comercial con terceros y productos', A_ID],
  ['B', 'compra X lleva Y con regalo x3, tope y almacén', R_ID],
  ['B', 'especial con paso 5 (mínimo y pack)', T4_ID],
  ['B', 'siguiente unidad con 12,5 %', DEC_ID],
] as const) {
  const p = php(id);
  let e: { id: number; codigo: string } | { error: string };
  try {
    e = await parametros.duplicar(admin, id, { inicio, fin: finSeguro });
  } catch (x) {
    e = { error: (x as { response?: { error?: string } }).response?.error ?? String(x) };
  }
  console.log(
    `\n=== Fase ${fase}: ${clave}\n  PHP ${JSON.stringify(p)} · ERP ${JSON.stringify(e)}`,
  );
  if (p.status !== 1 || !('id' in e)) {
    diferencias++;
    continue;
  }
  const cp = await copia(dbPhp, p.idPromo);
  const ce = await copia(dbErpPool, e.id);
  for (const k of Object.keys(cp) as Array<keyof typeof cp>) {
    if (!diferentes(cp[k], ce[k])) {
      console.log(`  igual      ${k}`);
      continue;
    }
    if (fase === 'A') diferencias++;
    console.log(
      `  ${fase === 'A' ? 'DIFERENCIA' : 'ESPERADA  '} ${k}\n    PHP ${JSON.stringify(cp[k])}\n    ERP ${JSON.stringify(ce[k])}`,
    );
  }
  if (fase === 'A') {
    const gp = await global(dbPhp);
    const ge = await global(dbErpPool);
    if (diferentes(gp, ge)) {
      diferencias++;
      console.log(
        `  DIFERENCIA auditoría global\n    PHP ${JSON.stringify(gp)}\n    ERP ${JSON.stringify(ge)}`,
      );
    } else console.log(`  igual      auditoría global (${gp.length})`);
  }
}

await dbPhp.end();
await dbErpPool.end();
console.log(
  diferencias === 0 ? '\nCero diferencias en la fase A.' : `\n${diferencias} diferencias.`,
);
process.exit(diferencias === 0 ? 0 : 1);
