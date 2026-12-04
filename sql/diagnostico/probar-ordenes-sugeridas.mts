/**
 * Crear órdenes de compra desde compras sugeridas (etapa 2), sobre una COPIA de mercaboy: una orden
 * por almacén, líneas como Dolibarr (rang, product_type, IVA sin truncar, cantidades decimales),
 * precio de la fuente o de la tarifa del proveedor elegido, precio negociado con y sin IVA,
 * historial de integros en la misma transacción, permisos y almacenes (global y elegir).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-ordenes-sugeridas.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { readFileSync, rmSync, mkdirSync } = await import('node:fs');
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
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { MovimientosStockRepositorio } =
  await import('../../libs/domain/src/inventario/movimientos-stock.repositorio.js');
const { MovimientosStockService } =
  await import('../../libs/domain/src/inventario/movimientos-stock.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { OrdenesCompraService } =
  await import('../../libs/domain/src/compras/ordenes-compra.service.js');
const { OrdenesCompraEdicionRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra-edicion.repositorio.js');
const { OrdenesCompraEdicionService } =
  await import('../../libs/domain/src/compras/ordenes-compra-edicion.service.js');
const { ComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/compras-sugeridas.repositorio.js');
const { ComprasSugeridasService } =
  await import('../../libs/domain/src/compras/compras-sugeridas.service.js');
const { ComprasSugeridasOrdenesService } =
  await import('../../libs/domain/src/compras/compras-sugeridas-ordenes.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_osug';
const DOCS = join(tmpdir(), 'documentos-prueba-osug');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
const volcado = join(tmpdir(), `osug-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    '-e',
    `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  ],
  { env: mysqlEnv },
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], {
  env: mysqlEnv,
});
rmSync(volcado);
// Los scripts propios, como se aplicarán en producción (los GRANT son del usuario de la app).
for (const script of [
  'sql/2026-12-04_categorias-proveedor-producto.sql',
  'sql/2026-12-04_ordenes-compra-linea.sql',
]) {
  const sinGrant = readFileSync(script, 'utf8')
    .split('\n')
    .filter((l) => !l.startsWith('GRANT'))
    .join('\n');
  // Dos veces: es idempotente.
  for (let i = 0; i < 2; i++) {
    execFileSync('mysql', [...mysqlArgs, COPIA, '-e', sinGrant], { env: mysqlEnv });
  }
}

const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  timezone: 'local',
});
type Fila = Record<string, unknown>;
const q = async (s: string, p: unknown[] = []) =>
  ((await pool.query(s, p)) as unknown as [Fila[]])[0];

// Los servicios de erp-node corren con los permisos de producción (erp_node + scripts nuevos);
// las comprobaciones (q) con el administrador.
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, [
  'sql/2026-12-04_ordenes-compra-linea.sql',
  'sql/2026-12-04_ordenes-compra-escrituras.sql',
]);
const poolServicios = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: limitado.usuario,
  password: limitado.clave,
  database: COPIA,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  timezone: 'local',
});
const db = drizzle({ client: poolServicios, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(db, poolServicios as never);
const reloj = new Reloj();
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS : env[k]),
} as never);

/** Servicios nuevos (las constantes se leen una vez por instancia). */
function servicios() {
  const constantes = new ConstantesService(new ConstantesRepositorio(db), {
    dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
  } as never);
  const almacenes = new AlmacenesService(new AlmacenesRepositorio(db));
  const alcances = new AlcanceComprasService(constantes, almacenes);
  const documentos = new DocumentosService(
    new DocumentosRepositorio(db),
    transacciones,
    constantes,
    config,
    reloj,
  );
  const ordenesRepo = new OrdenesCompraRepositorio(db);
  const ordenes = new OrdenesCompraService(ordenesRepo, constantes, alcances, documentos);
  const edicion = new OrdenesCompraEdicionService(
    new OrdenesCompraEdicionRepositorio(),
    ordenesRepo,
    transacciones,
    constantes,
    alcances,
    almacenes,
    new MovimientosStockService(new MovimientosStockRepositorio()),
    documentos,
    reloj,
  );
  const repo = new ComprasSugeridasRepositorio(db);
  const sugeridas = new ComprasSugeridasService(repo, constantes, alcances, almacenes, reloj);
  return {
    ordenes,
    sugeridas,
    crear: new ComprasSugeridasOrdenesService(sugeridas, repo, edicion),
  };
}
const fijar = async (nombre: string, valor: string | null) => {
  await q('DELETE FROM llx_const WHERE name = ? AND entity IN (0, 1)', [nombre]);
  if (valor !== null) {
    await q(
      "INSERT INTO llx_const (name, entity, value, type, visible) VALUES (?, 1, ?, 'chaine', 0)",
      [nombre, valor],
    );
  }
};
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
let fallas = 0;
const comprobar = (nombre: string, ok: boolean, detalle?: unknown) => {
  if (!ok) fallas++;
  console.log(
    `${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok || detalle === undefined ? '' : ` → ${JSON.stringify(detalle)}`}`,
  );
};
const lineasDe = (id: number) =>
  q(
    `SELECT fk_product, qty, subprice, tva_tx, remise_percent, total_ht, total_tva, total_ttc, rang, product_type
     FROM llx_commande_fournisseurdet WHERE fk_commande = ? ORDER BY rang`,
    [id],
  );

// Un producto con tarifa de un proveedor (con IVA no entero si hay) y otro cualquiera.
const [conTarifa] = await q(
  `SELECT pf.fk_product, pf.fk_soc, pf.unitprice, pf.remise_percent, pf.tva_tx
   FROM llx_product_fournisseur_price pf JOIN llx_product p ON p.rowid = pf.fk_product
   WHERE pf.unitprice > 0 AND p.tosell = 1 AND p.fk_product_type = 0
   ORDER BY pf.rowid DESC LIMIT 1`,
);
const PROV = Number(conTarifa!.fk_soc);
const P1 = Number(conTarifa!.fk_product);
const [otro] = await q(
  `SELECT p.rowid FROM llx_product p
   WHERE p.tosell = 1 AND p.fk_product_type = 0 AND p.rowid <> ?
     AND NOT EXISTS (SELECT 1 FROM llx_product_fournisseur_price pf WHERE pf.fk_product = p.rowid AND pf.fk_soc = ?)
   ORDER BY p.rowid DESC LIMIT 1`,
  [P1, PROV],
);
const P2 = Number(otro!.rowid);
console.log(`Proveedor ${PROV}; producto con tarifa ${P1}; producto sin tarifa ${P2}`);

// ── Fuente de proveedor: la tarifa del proveedor elegido manda ──
await fijar('INTEGROS_COMPRAS_SUGERIDAS_PRECIO', 'ultimo_proveedor');
await fijar('INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA', '1');
let s = servicios();
const fuente = (await s.sugeridas.preciosParaOrden(admin, [P1, P2])).precios;
const r1 = await s.crear.crearOrdenes(
  admin,
  {
    idProveedor: PROV,
    periodo: 'month',
    ordenes: [
      {
        idAlmacen: null,
        lineas: [
          { idProducto: P1, cantidad: '2.5' },
          { idProducto: P2, cantidad: '3', precioNegociado: '1190' },
        ],
      },
    ],
  },
  todo,
);
const o1 = r1.ordenes[0]!;
comprobar('global: una orden en borrador sin almacén', o1.id !== null && o1.idAlmacen === null, o1);
const l1 = await lineasDe(o1.id!);
const neto = (
  Number(conTarifa!.unitprice) *
  (1 - Number(conTarifa!.remise_percent ?? 0) / 100)
).toFixed(2);
comprobar(
  'línea 1: tarifa del proveedor (neta), cantidad decimal, IVA de la tarifa, rang 1, producto',
  Number(l1[0]?.fk_product) === P1 &&
    Number(l1[0]?.qty) === 2.5 &&
    Number(l1[0]?.subprice).toFixed(2) === neto &&
    Number(l1[0]?.tva_tx) === Number(conTarifa!.tva_tx) &&
    Number(l1[0]?.rang) === 1 &&
    Number(l1[0]?.product_type) === 0,
  { linea: l1[0], neto, tarifa: conTarifa, fuente: fuente.get(P1) },
);
const iva2 = Number(fuente.get(P2)?.iva ?? 0);
comprobar(
  'línea 2: negociado con IVA (1190) → subprice sin IVA y total_ttc ≈ 3 × 1190',
  Number(l1[1]?.rang) === 2 &&
    Math.abs(Number(l1[1]?.subprice) - 1190 / (1 + iva2 / 100)) < 0.01 &&
    Math.abs(Number(l1[1]?.total_ttc) - 3570) < 0.05,
  { linea: l1[1], iva2 },
);
const [cab] = await q(
  'SELECT fk_statut, fk_soc, total_ht, total_tva, total_ttc, fk_user_author FROM llx_commande_fournisseur WHERE rowid = ?',
  [o1.id],
);
const suma = l1.reduce((a, l) => a + Number(l.total_ttc), 0);
comprobar(
  'cabecera: borrador del proveedor con totales = suma de líneas',
  Number(cab?.fk_statut) === 0 &&
    Number(cab?.fk_soc) === PROV &&
    Math.abs(Number(cab?.total_ttc) - suma) < 0.001,
  { cab, suma },
);
const hist = await q('SELECT * FROM llx_integros_compras_ordenes_historial WHERE fk_order = ?', [
  o1.id,
]);
comprobar(
  'historial: una fila con proveedor, ref, período y productos',
  hist.length === 1 &&
    Number(hist[0]!.fk_soc) === PROV &&
    hist[0]!.order_ref === o1.ref &&
    hist[0]!.periodo === 'month' &&
    Number(hist[0]!.total_productos) === 2 &&
    Number(hist[0]!.fk_user) === 1,
  hist,
);
const evento = await q(
  "SELECT code FROM llx_actioncomm WHERE fk_element = ? AND elementtype = 'order_supplier'",
  [o1.id],
);
comprobar('evento de creación como Dolibarr', evento.length >= 1, evento);

// ── Negociado sin IVA y fuente que no es de proveedor ──
await fijar('INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA', '0');
await fijar('INTEGROS_COMPRAS_SUGERIDAS_PRECIO', 'pmp');
s = servicios();
const fuentePmp = (await s.sugeridas.preciosParaOrden(admin, [P1])).precios.get(P1)!;
const r2 = await s.crear.crearOrdenes(
  admin,
  {
    idProveedor: PROV,
    ordenes: [
      {
        idAlmacen: null,
        lineas: [
          { idProducto: P1, cantidad: '1' },
          { idProducto: P2, cantidad: '1', precioNegociado: '1000' },
        ],
      },
    ],
  },
  todo,
);
const l2 = await lineasDe(r2.ordenes[0]!.id!);
comprobar(
  'fuente pmp: precio de la grilla, no la tarifa del proveedor',
  Math.abs(Number(l2[0]?.subprice) - Number(fuentePmp.precio)) < 0.01 &&
    r2.ordenes[0]!.sinPrecio === (Number(fuentePmp.precio) > 0 ? 0 : 1),
  { linea: l2[0], fuentePmp, r: r2.ordenes[0] },
);
comprobar('negociado sin IVA: subprice = 1000', Number(l2[1]?.subprice) === 1000, l2[1]);
const [h2] = await q(
  'SELECT periodo FROM llx_integros_compras_ordenes_historial WHERE fk_order = ?',
  [r2.ordenes[0]!.id],
);
comprobar('período por defecto: week', h2?.periodo === 'week', h2);

// ── Permisos ──
const sinPermiso = await s.crear
  .crearOrdenes(
    { ...admin, id: 2, admin: false },
    {
      idProveedor: PROV,
      ordenes: [{ idAlmacen: null, lineas: [{ idProducto: P1, cantidad: '1' }] }],
    },
    (p) => p === 'fournisseur.commande.lire',
  )
  .then(
    () => null,
    (e: { status?: number }) => e.status,
  );
comprobar('sin fournisseur.commande.creer: 403', sinPermiso === 403, sinPermiso);

// ── Compras por almacén, quien elige: una orden por almacén ──
await fijar('MAIN_MODULE_PRECIOS', '1');
await fijar('PRECIOS_COMPRA_POR_ALMACEN', '1');
s = servicios();
const opciones = await s.sugeridas.opciones(admin, todo);
type Nodo = { id: number; hijos?: Nodo[] };
const hojas = (ns: Nodo[]): number[] =>
  ns.flatMap((x) => (x.hijos?.length ? hojas(x.hijos) : [x.id]));
const ids = hojas((opciones.almacenes as { opciones?: Nodo[] }).opciones ?? []).slice(0, 2);
const r3 = await s.crear.crearOrdenes(
  admin,
  {
    idProveedor: PROV,
    ordenes: [
      ...ids.map((id, i) => ({
        idAlmacen: id,
        lineas: [{ idProducto: i ? P2 : P1, cantidad: '4' }],
      })),
      { idAlmacen: null, lineas: [{ idProducto: P2, cantidad: '1' }] },
    ],
  },
  todo,
);
const creadas = r3.ordenes.filter((o) => o.id !== null);
const fk = await q(
  `SELECT fk_object, fk_almacen_compra FROM llx_commande_fournisseur_extrafields
   WHERE fk_object IN (${creadas.map((o) => o.id).join(',') || 0})`,
);
const almacenDe = (id: number | null) =>
  Number(fk.find((f) => Number(f.fk_object) === id)?.fk_almacen_compra);
comprobar(
  `por almacén (${ids.length} elegibles): una orden por almacén; la que no trae almacén falla sola`,
  ids.length > 0 &&
    ids.every((id, i) => almacenDe(r3.ordenes[i]!.id) === id) &&
    r3.ordenes.at(-1)!.id === null &&
    r3.ordenes.at(-1)!.error === 'Elige el almacén de cada orden de compra.',
  { r3: r3.ordenes, fk, opciones: opciones.almacenes },
);
const [h3] = await q(
  'SELECT fk_almacen, almacen_label FROM llx_integros_compras_ordenes_historial WHERE fk_order = ?',
  [r3.ordenes[0]!.id],
);
comprobar(
  'historial con el almacén y su etiqueta',
  Number(h3?.fk_almacen) === ids[0] && !!h3?.almacen_label,
  h3,
);

await pool.end();
await poolServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], { env: mysqlEnv });
rmSync(DOCS, { recursive: true, force: true });
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} falla(s).`);
process.exit(fallas === 0 ? 0 : 1);
