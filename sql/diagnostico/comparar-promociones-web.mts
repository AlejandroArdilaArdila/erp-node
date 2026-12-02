/**
 * Comparador de la consulta de promociones: integros (PHP, php/promociones-copia.php) contra
 * erp-node (PromocionesWebService) sobre una COPIA de mercaboy, con promociones de ejemplo
 * sembradas en la copia (mercaboy tiene una sola): comercial activa con clientes, categoría de
 * proveedores, almacén y productos vendidos; compra X lleva Y con regalo, en edición y vencida;
 * siguiente unidad suspendida sin productos.
 *
 * Compara listado, ficha e historial campo por campo. Diferencias a propósito (docs/promociones.md):
 * el estado "expirada" calculado y las ventas (vigencia con hora, mismas facturas en todas partes,
 * productos del paso 5): se muestran lado a lado, sin contarlas.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-promociones-web.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { PromocionesWebRepositorio } =
  await import('../../libs/domain/src/productos/promociones-web.repositorio.js');
const { PromocionesWebService } =
  await import('../../libs/domain/src/productos/promociones-web.service.js');
const { VentasProductosRepositorio } =
  await import('../../libs/domain/src/facturacion/ventas-productos.repositorio.js');
const { VentasProductosService } =
  await import('../../libs/domain/src/facturacion/ventas-productos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_promociones';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-promociones');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (q: string) => execFileSync('mysql', [...mysqlArgs, '-e', q], { env: mysqlEnv });

rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `promos-cmp-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
mysql(
  `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);

const db = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
type Filas = Array<Record<string, unknown>>;
const q = async (s: string, p: unknown[] = []) => ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- escenarios sembrados en la copia
const vendidos = (
  await q(`SELECT fd.fk_product AS id FROM llx_facturedet fd JOIN llx_facture f ON f.rowid = fd.fk_facture
           WHERE f.fk_statut IN (1,2) AND fd.fk_product > 0 GROUP BY fd.fk_product ORDER BY COUNT(*) DESC LIMIT 4`)
).map((r) => Number(r.id));
const clientes = (
  await q('SELECT rowid AS id FROM llx_societe WHERE client IN (1,2) ORDER BY rowid LIMIT 2')
).map((r) => Number(r.id));
// Mercaboy no tiene categorías de clientes ni de proveedores: se crean en la copia.
const categoria = async (type: number, label: string) => {
  const r = (await db.query(
    'INSERT INTO llx_categorie (entity, fk_parent, label, type, visible) VALUES (1, 0, ?, ?, 1)',
    [label, type],
  )) as unknown as [{ insertId: number }];
  return r[0].insertId;
};
const catProv = [await categoria(1, 'Proveedores de prueba')];
const catCli = [await categoria(2, 'Clientes de prueba')];
const bodega = (
  await q('SELECT rowid AS id FROM llx_entrepot WHERE fk_parent IS NULL OR fk_parent = 0 LIMIT 1')
).map((r) => Number(r.id));
const nueva = async (datos: Record<string, unknown>) => {
  const campos = {
    product_number: 0,
    selected_customers: 0,
    purchasing_customers: 0,
    product_count: 0,
    applied_discounts: 0,
    ...datos,
  };
  const c = Object.keys(campos);
  const r = (await db.query(
    `INSERT INTO llx_integros_promociones (${c.join(', ')}) VALUES (${c.map(() => '?').join(', ')})`,
    Object.values(campos),
  )) as unknown as [{ insertId: number }];
  return r[0].insertId;
};
const a = await nueva({
  code: 'PMCMP-A',
  description: 'Comercial 10% clientes elegidos',
  entity: 1,
  status: 2,
  discount_type: 1,
  discount_type_promotion: 1,
  discount: 10,
  priority: '2',
  date_start: '2026-11-01 08:00:00',
  date_end: '2027-01-31 20:00:00',
  applies_to: 3,
  selected_suppliers: 2,
  applies_to_almacenes: 2,
  only_promotion: 1,
  all_price_levels: 0,
  price_levels: '1,3',
  validate_cost: 1,
  discount_with_tax: 0,
  receipt_message: 'Gracias por comprar',
  auditoria: JSON.stringify([
    { fecha: '2026-11-02 10:00:00', fk_user: 1, usuario: 'Admin', accion: 'Creada', cambios: [] },
    {
      fecha: '2026-11-03 11:00:00',
      fk_user: 1,
      usuario: 'Admin',
      accion: 'Modificada',
      cambios: [
        { campo: 'Descuento', antes: '5', despues: '10' },
        { campo: 'Prioridad', antes: '1', despues: '2' },
      ],
    },
  ]),
});
for (const p of vendidos.slice(0, 3))
  await q('INSERT INTO llx_integros_promociones_products (fk_prom, fk_product) VALUES (?, ?)', [
    a,
    p,
  ]);
for (const c of clientes)
  await q('INSERT INTO llx_integros_promociones_customers (fk_prom, fk_soc) VALUES (?, ?)', [a, c]);
for (const c of catProv)
  await q(
    'INSERT INTO llx_integros_promociones_categories_suppliers (fk_prom, fk_category) VALUES (?, ?)',
    [a, c],
  );
for (const b of bodega)
  await q('INSERT INTO llx_integros_promociones_almacenes (fk_prom, fk_entrepot) VALUES (?, ?)', [
    a,
    b,
  ]);
await q(
  "INSERT INTO llx_integros_promociones_terceros_audit (fk_prom, tipo, fk_elemento, accion, detalle, fk_user, datec) VALUES (?, 'Cliente', ?, 'Agregado', NULL, 1, '2026-11-02 10:05:00')",
  [a, clientes[0]],
);
await q(
  "INSERT INTO llx_integros_promociones_products_audit (fk_prom, fk_product, accion, campo, valor_anterior, valor_nuevo, fk_user, datec) VALUES (?, ?, 'Modificado', 'descuento', '5', '10', 1, '2026-11-03 11:00:00')",
  [a, vendidos[0]],
);
const b = await nueva({
  code: 'PMCMP-B',
  description: 'Compra 2 lleva 1 (vencida)',
  entity: 1,
  status: 1,
  discount_type: 3,
  priority: '1',
  date_start: '2026-10-01 00:00:00',
  date_end: '2026-11-15 23:59:00',
  applies_to: 2,
  selected_suppliers: 1,
  applies_to_almacenes: 1,
});
const [ppB] = (await db.query(
  'INSERT INTO llx_integros_promociones_products (fk_prom, fk_product, cantidad_compra, cantidad_regalo) VALUES (?, ?, 2, 1)',
  [b, vendidos[3] ?? vendidos[0]],
)) as unknown as [{ insertId: number }];
await q(
  'INSERT INTO llx_integros_promociones_products_regalos (fk_pp, fk_product, cantidad_regalo) VALUES (?, ?, 1)',
  [ppB.insertId, vendidos[1]],
);
for (const c of catCli)
  await q('INSERT INTO llx_integros_promociones_categories (fk_prom, fk_category) VALUES (?, ?)', [
    b,
    c,
  ]);
await nueva({
  code: 'PMCMP-C',
  description: 'Segunda unidad suspendida',
  entity: 1,
  status: 3,
  discount_type: 2,
  discount_type_promotion: 1,
  discount: 50,
  buy_quantity: 2,
  priority: '3',
  date_start: '2026-12-01 00:00:00',
  date_end: '2027-02-01 00:00:00',
  applies_to: 1,
  selected_suppliers: 3,
  applies_to_almacenes: 1,
});

// ---------------------------------------------------------------- integros y erp-node
const r = spawnSync('php83', ['sql/diagnostico/php/promociones-copia.php'], {
  env: { ...env, COPIA, DOCUMENTOS },
  maxBuffer: 64 * 1024 * 1024,
});
if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
const php = JSON.parse(r.stdout.toString()) as {
  listado: Filas;
  fichas: Record<
    string,
    {
      ficha: Record<string, unknown>;
      auditoria: { rows: Filas };
      productos: { productos: Filas; productosDescuento: Filas };
    }
  >;
};
const dbErp = drizzle({ client: db, schema: esquema, mode: 'default' }) as never;
const servicio = new PromocionesWebService(
  new PromocionesWebRepositorio(dbErp),
  new VentasProductosService(new VentasProductosRepositorio(dbErp)),
  new Reloj(),
);
const erp = await servicio.consultar(1, { cantidad: 500 });

let diferencias = 0;
const igual = (que: string, x: unknown, y: unknown) => {
  const jx = JSON.stringify(x);
  const jy = JSON.stringify(y);
  if (jx !== jy) {
    diferencias++;
    console.log(`  DIFERENCIA ${que}: PHP ${jx} ERP ${jy}`);
  }
};
const estadoPhp = (s: unknown, fin: string) => {
  const ahora = new Date().toLocaleString('sv-SE').slice(0, 16);
  if (Number(s) === 4 || fin < ahora) return 'expirada';
  return ({ 1: 'edicion', 2: 'activa', 3: 'suspendida' } as Record<number, string>)[Number(s)];
};
const numero = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

console.log(`Listado: PHP ${php.listado.length} promociones, ERP ${erp.total}`);
igual(
  'orden del listado',
  php.listado.map((p) => Number(p.idPromocion)),
  erp.filas.map((f) => f.id),
);
for (const p of php.listado) {
  const id = Number(p.idPromocion);
  const e = erp.filas.find((f) => f.id === id);
  console.log(
    `\n=== ${String(p.code)} (#${id}) estado integros ${String(p.status)} → ERP ${e?.estado}`,
  );
  if (!e) {
    diferencias++;
    continue;
  }
  igual(
    'listado',
    [
      p.code,
      p.descripcion,
      Number(p.discount_type),
      Number(p.priority),
      p.date_start,
      p.date_end,
      Number(p.applies_to),
      Number(p.selected_suppliers),
      Number(p.numero_productos),
    ],
    [
      e.codigo,
      e.descripcion,
      e.tipo,
      e.prioridad,
      e.inicio,
      e.fin,
      e.clientes,
      e.proveedores,
      e.productos,
    ],
  );
  igual('estado (expirada por fecha)', estadoPhp(p.status, String(p.date_end)), e.estado);
  const f = php.fichas[id]!;
  const ficha = await servicio.ficha(1, id);
  const pf = f.ficha;
  igual(
    'ficha',
    [
      numero(pf.tipo_descuentoAplicado),
      numero(pf.descuento),
      numero(pf.cantidad_compra),
      Number(pf.applies_to_almacenes) || 1,
      numero(pf.valor_minimo_compra),
      pf.cantidad_minima_productos,
      pf.cantidad_maxima_productos,
      pf.solo_promocion === 1,
      pf.todos_niveles_precio === 1,
      pf.descuento_no_suma_minimo === 1,
      pf.validar_costo === 1,
      pf.descuento_con_iva === 1,
      pf.mensaje_tirilla || null,
      pf.almacenes,
    ],
    [
      ficha.tipoDescuento,
      numero(ficha.descuento),
      ficha.cantidadCompra,
      ficha.almacenes,
      numero(ficha.valorMinimoCompra),
      ficha.cantidadMinimaProductos,
      ficha.cantidadMaximaProductos,
      ficha.soloPromocion,
      ficha.todosLosPrecios,
      ficha.descuentoNoSumaMinimo,
      ficha.validarCosto,
      ficha.descuentoConIva,
      ficha.mensajeTirilla,
      ficha.almacenesElegidos.map((x) => x.id),
    ],
  );
  const esperadas = { [a]: [0, 1], [b]: [1, 0] }[id] ?? [0, 0];
  igual('categorías elegidas (clientes, proveedores)', esperadas, [
    ficha.categoriasClientes.length,
    ficha.categoriasProveedores.length,
  ]);
  const aud = await servicio.auditoria(id);
  igual('historial', f.auditoria.rows, aud.promocion);
  const prods = f.productos.productos ?? [];
  igual(
    'productos (paso 4)',
    prods.map((x) => [
      x.fk_product,
      x.ref,
      x.label,
      x.cantidad_compra,
      x.cantidad_regalo,
      x.regalosCount,
    ]),
    ficha.lineas.map((x) => [
      x.idProducto,
      x.ref,
      x.nombre,
      x.cantidadCompra ?? 0,
      x.cantidadRegalo ?? 0,
      x.regalos.length,
    ]),
  );
  const desc = f.productos.productosDescuento ?? [];
  igual(
    'productos con descuento (paso 5)',
    desc.map((x) => [
      x.fk_product,
      x.ref,
      x.tipoDescuento,
      numero(x.descuento),
      x.cantidadMinima,
      x.cantidadMaxima,
      x.aplicaPack === 1,
    ]),
    ficha.lineasDescuento.map((x) => [
      x.idProducto,
      x.ref,
      x.tipoDescuento,
      numero(x.descuento),
      numero(x.cantidadMinima),
      numero(x.cantidadMaxima),
      x.aplicaPack,
    ]),
  );
  console.log(
    `  terceros: clientes ${ficha.clientesElegidos.length}, cat. clientes ${ficha.categoriasClientes.length}, proveedores ${ficha.proveedoresElegidos.length}, cat. proveedores ${ficha.categoriasProveedores.length}; auditoría terceros ${aud.terceros.length}, productos ${aud.productos.length}`,
  );
  console.log(
    `  compradores: integros (listado) ${String(p.purchasing_customers)} · ERP ${e.compradores}`,
  );
  for (const x of [...prods, ...desc]) {
    const l = [...ficha.lineas, ...ficha.lineasDescuento].find(
      (y) => y.idProducto === Number(x.fk_product),
    );
    console.log(
      `  ventas ${String(x.ref)}: integros ${String(x.unidadesVendidas)} u / ${String(x.totalVendido)} · ERP ${l?.ventas.unidades} u / ${l?.ventas.totalSinImpuestos} (costo integros ${String(x.costo)} · ERP ${l?.costo})`,
    );
  }
}
await db.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
