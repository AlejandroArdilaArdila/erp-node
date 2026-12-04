/**
 * Orden de compra por línea (categoría de proveedor), sobre una COPIA de mercaboy con
 * sql/2026-12-04_ordenes-compra-linea.sql aplicado (sin sus GRANT): buscar la línea por nombre y
 * código, sus proveedores, crear el borrador con línea y descuento (observaciones obligatorias),
 * la grilla (rotación, stock, margen, precio de compra con los otros proveedores, sugerida) y
 * guardar lo pedido: precio negociado solo en la orden, producto nuevo para el proveedor con su
 * tarifa al precio más alto de los otros, cambiar y quitar. Usa los datos de prueba de la línea
 * PRUEBA (id 234) que existen en mercaboy; si no están, termina sin probar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-orden-por-linea.mts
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
const { OrdenesCompraLineaRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra-linea.repositorio.js');
const { OrdenesCompraLineaService } =
  await import('../../libs/domain/src/compras/ordenes-compra-linea.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_olinea';
const DOCS = join(tmpdir(), 'documentos-prueba-olinea');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
const volcado = join(tmpdir(), `olinea-${process.pid}.sql`);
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

const LINEA = 234;
const PROVEEDOR = 141; // Compensar: sin tarifa de 5490, 9944 y 8682
if ((await q('SELECT rowid FROM llx_categorie WHERE rowid = ?', [LINEA])).length === 0) {
  console.log('No están los datos de prueba (línea 234): nada que probar.');
  await pool.end();
  process.exit(0);
}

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
const constantes = new ConstantesService(new ConstantesRepositorio(db), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(db, poolServicios as never);
const reloj = new Reloj();
const almacenes = new AlmacenesService(new AlmacenesRepositorio(db));
const alcances = new AlcanceComprasService(constantes, almacenes);
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS : env[k]),
} as never);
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
const sugeridas = new ComprasSugeridasService(
  new ComprasSugeridasRepositorio(db),
  constantes,
  alcances,
  almacenes,
  reloj,
);
const porLinea = new OrdenesCompraLineaService(
  new OrdenesCompraLineaRepositorio(db),
  ordenes,
  edicion,
  sugeridas,
  alcances,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

let fallas = 0;
const comprobar = (nombre: string, ok: boolean, detalle?: unknown) => {
  if (!ok) fallas++;
  console.log(
    `${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok || detalle === undefined ? '' : ` → ${JSON.stringify(detalle)}`}`,
  );
};
const error = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return null;
  } catch (e) {
    return (e as { response?: { error?: string } }).response?.error ?? String(e);
  }
};

// ── Línea y proveedores ──
const porNombre = await porLinea.buscarLineas(admin, 'prueba com', todo);
const porCodigo = await porLinea.buscarLineas(admin, 'PRUEBA', todo);
comprobar(
  'buscar la línea por nombre y por código (el código exacto primero)',
  porNombre.some((l) => l.id === LINEA) && porCodigo[0]?.id === LINEA,
  { porNombre, porCodigo: porCodigo.slice(0, 3) },
);
comprobar('la línea cuenta 3 proveedores activos', porCodigo[0]?.proveedores === 3, porCodigo[0]);
const provs = await porLinea.proveedores(admin, LINEA, todo);
comprobar(
  'proveedores de la línea: 137, 140 y 141',
  JSON.stringify(provs.map((p) => p.id).sort()) === JSON.stringify([137, 140, 141]),
  provs,
);

// ── Crear ──
const sinNota = await error(() =>
  edicion.crear(
    admin,
    { idProveedor: PROVEEDOR, idLinea: LINEA, descuentoGlobal: '5', lineas: [] },
    todo,
  ),
);
comprobar('descuento global sin observaciones: rechazado', sinNota !== null, sinNota);
const fueraDeLinea = await error(() =>
  edicion.crear(admin, { idProveedor: 136, idLinea: LINEA, lineas: [] }, todo),
);
comprobar('proveedor que no está en la línea: rechazado', fueraDeLinea !== null, fueraDeLinea);
const creada = await edicion.crear(
  admin,
  {
    idProveedor: PROVEEDOR,
    idLinea: LINEA,
    descuentoGlobal: '5',
    notaPublica: 'Descuento por volumen acordado',
    lineas: [],
  },
  todo,
);
const [fila] = await q(
  'SELECT erp_fk_linea, erp_descuento_global FROM llx_commande_fournisseur WHERE rowid = ?',
  [creada.id],
);
comprobar(
  'borrador creado con línea y descuento',
  Number(fila?.erp_fk_linea) === LINEA && Number(fila?.erp_descuento_global) === 5,
  fila,
);
const ficha = await ordenes.ficha(admin, creada.id, todo);
comprobar(
  'la ficha trae línea, código y descuento',
  ficha.idLinea === LINEA && ficha.codigoLinea === 'PRUEBA' && ficha.descuentoGlobal === '5',
  { idLinea: ficha.idLinea, codigo: ficha.codigoLinea, descuento: ficha.descuentoGlobal },
);
const quitarNota = await error(() =>
  edicion.editarCabecera(admin, creada.id, { notaPublica: null }, todo),
);
comprobar('quitar las observaciones con descuento: rechazado', quitarNota !== null, quitarNota);

// ── Grilla ──
const grilla = await porLinea.productos(admin, creada.id, todo);
const f = (id: number) => grilla.filas.find((x) => x.id === id);
const IDS_LINEA = [5081, 5339, 5396, 5477, 6455, 7358, 8171, 9625, 5490, 9944, 8682];
comprobar(
  'la grilla trae los 11 productos de la línea',
  IDS_LINEA.every((id) => f(id)?.enLinea),
  grilla.filas.filter((x) => x.enLinea).map((x) => x.id),
);
comprobar(
  'productos del proveedor fuera de la línea también aparecen',
  grilla.filas.every((x) => x.enLinea || x.delProveedor),
);
const pina = f(5081)!;
comprobar(
  'Piña: precio de Compensar y Protección (6200) en los otros',
  pina.delProveedor &&
    pina.precioCompra !== null &&
    pina.otrosProveedores.some((o) => o.idProveedor === 140 && o.precio === '6200'),
  pina,
);
const proleche = f(5490)!;
comprobar(
  'Proleche (Compensar no la tiene): el más alto de los otros, 31200',
  !proleche.delProveedor && proleche.fuentePrecio === 'otros' && proleche.precioCompra === '31200',
  {
    precio: proleche.precioCompra,
    fuente: proleche.fuentePrecio,
    otros: proleche.otrosProveedores,
  },
);
comprobar(
  'rotación, stock y sugerida vienen de compras sugeridas',
  grilla.filas.every(
    (x) => x.rotacion !== undefined && x.stock !== undefined && x.sugerida !== undefined,
  ),
);
console.log(
  '      muestra:',
  grilla.filas.slice(0, 4).map((x) => ({
    id: x.id,
    rot: x.rotacion,
    stock: x.stock,
    sug: x.sugerida,
    compra: x.precioCompra,
    fuente: x.fuentePrecio,
    margen: x.margen,
  })),
);

// ── Guardar ──
const tarifasAntes = await q(
  'SELECT COUNT(*) AS n FROM llx_product_fournisseur_price WHERE fk_soc = ? AND fk_product = 5490',
  [PROVEEDOR],
);
const r1 = await porLinea.guardar(
  admin,
  creada.id,
  {
    lineas: [
      { idProducto: 5081, cantidad: '10' },
      { idProducto: 5339, cantidad: '4', precioNegociado: '2500' },
      { idProducto: 5490, cantidad: '2' },
    ],
  },
  todo,
);
comprobar(
  'guardar: 3 agregadas y 1 tarifa nueva',
  r1.agregadas === 3 && r1.tarifasNuevas === 1,
  r1,
);
const tarifaNueva = await q(
  'SELECT price, unitprice, quantity, remise_percent FROM llx_product_fournisseur_price WHERE fk_soc = ? AND fk_product = 5490',
  [PROVEEDOR],
);
comprobar(
  'Proleche queda en la lista de Compensar a 31200',
  Number(tarifasAntes[0]?.n) === 0 &&
    tarifaNueva.length === 1 &&
    Number(tarifaNueva[0]?.unitprice) === 31200,
  tarifaNueva,
);
const negociada = await q(
  'SELECT subprice FROM llx_commande_fournisseurdet WHERE fk_commande = ? AND fk_product = 5339',
  [creada.id],
);
const tarifaAvena = await q(
  'SELECT unitprice FROM llx_product_fournisseur_price WHERE fk_soc = ? AND fk_product = 5339',
  [PROVEEDOR],
);
comprobar(
  'precio negociado solo en la orden (la tarifa no cambia)',
  Number(negociada[0]?.subprice) === 2500 && Number(tarifaAvena[0]?.unitprice) !== 2500,
  { negociada, tarifaAvena },
);
const despues = await porLinea.productos(admin, creada.id, todo);
const avena = despues.filas.find((x) => x.id === 5339)!;
comprobar(
  'la grilla precarga lo pedido',
  avena.enOrden?.cantidad !== undefined &&
    Number(avena.enOrden.cantidad) === 4 &&
    Number(avena.enOrden.precio) === 2500,
  avena.enOrden,
);
const r2 = await porLinea.guardar(
  admin,
  creada.id,
  {
    lineas: [
      { idProducto: 5081, cantidad: '12' },
      { idProducto: 5339, cantidad: '0' },
    ],
  },
  todo,
);
comprobar('cambiar una y quitar otra', r2.cambiadas === 1 && r2.quitadas === 1, r2);
const lineasOrden = await q(
  'SELECT fk_product, qty, rang FROM llx_commande_fournisseurdet WHERE fk_commande = ? ORDER BY rang',
  [creada.id],
);
const total = await q('SELECT total_ht FROM llx_commande_fournisseur WHERE rowid = ?', [creada.id]);
const precioPina = Number(pina.precioCompra);
comprobar(
  'líneas renumeradas y total recalculado',
  lineasOrden.length === 2 &&
    lineasOrden.map((l) => Number(l.rang)).join() === '1,2' &&
    Math.abs(Number(total[0]?.total_ht) - (12 * precioPina + 2 * 31200)) < 0.01,
  { lineasOrden, total, precioPina },
);
const sinPrecio = await error(() =>
  porLinea.guardar(admin, creada.id, { lineas: [{ idProducto: 999999999, cantidad: '1' }] }, todo),
);
comprobar('producto inexistente o sin precio: rechazado', sinPrecio !== null, sinPrecio);
await edicion.validar(admin, creada.id, {}, todo);
const validada = await error(() =>
  porLinea.guardar(admin, creada.id, { lineas: [{ idProducto: 5081, cantidad: '1' }] }, todo),
);
comprobar('orden validada: ya no se pide por la grilla', validada !== null, validada);

console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
await pool.end();
await poolServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], { env: mysqlEnv });
process.exit(fallas === 0 ? 0 : 1);
