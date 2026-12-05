/**
 * Factura de proveedor por línea (como la orden de compra), sobre una COPIA de mercaboy con
 * sql/2026-12-05_facturas-proveedor-linea.sql aplicado y los servicios con los permisos de
 * producción (usuario-limitado): buscar la línea y sus proveedores con el permiso de facturas, crear
 * la factura sin orden con línea (el proveedor debe estar en ella), la grilla (los productos de la
 * línea, los del proveedor y los ya facturados, con precio de compra y los otros proveedores) y
 * guardar desde la grilla: agregar con el precio de compra o el escrito, producto que el proveedor
 * no tiene (precio más alto de los otros, sin crearle tarifa), cambiar cantidad conservando el
 * precio, cambiar el precio, quitar; totales recalculados. Usa los datos de prueba de la línea
 * PRUEBA (id 234) que existen en mercaboy; si no están, termina sin probar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-factura-por-linea.mts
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
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { FacturasProveedorLineaService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-linea.service.js');
const { OrdenesCompraLineaRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra-linea.repositorio.js');
const { ComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/compras-sugeridas.repositorio.js');
const { ComprasSugeridasService } =
  await import('../../libs/domain/src/compras/compras-sugeridas.service.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_flinea';
const DOCS = join(tmpdir(), 'documentos-prueba-flinea');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
const volcado = join(tmpdir(), `flinea-${process.pid}.sql`);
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
  'sql/2026-12-05_facturas-proveedor-linea.sql',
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
const PROVEEDOR = 141; // Compensar: sin tarifa de 5490 (Proleche)
if ((await q('SELECT rowid FROM llx_categorie WHERE rowid = ?', [LINEA])).length === 0) {
  console.log('No están los datos de prueba (línea 234): nada que probar.');
  await pool.end();
  process.exit(0);
}

// Los servicios de erp-node corren con los permisos de producción; las comprobaciones (q) con el
// administrador.
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, [
  'sql/2026-12-04_ordenes-compra-linea.sql',
  'sql/2026-12-04_ordenes-compra-escrituras.sql',
  'sql/2026-12-05_facturas-proveedor-borrador.sql',
  'sql/2026-12-05_facturas-proveedor-lineas.sql',
  'sql/2026-12-05_facturas-proveedor-linea.sql',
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
const consulta = new FacturasProveedorRepositorio(db);
const edicionRepo = new FacturasProveedorEdicionRepositorio();
const edicion = new FacturasProveedorEdicionService(
  edicionRepo,
  consulta,
  new OrdenesCompraRepositorio(db),
  transacciones,
  constantes,
  alcances,
  almacenes,
  new DocumentosService(new DocumentosRepositorio(db), transacciones, constantes, config, reloj),
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const sugeridas = new ComprasSugeridasService(
  new ComprasSugeridasRepositorio(db),
  constantes,
  alcances,
  almacenes,
  reloj,
);
const porLinea = new FacturasProveedorLineaService(
  new OrdenesCompraLineaRepositorio(db),
  edicionRepo,
  consulta,
  edicion,
  sugeridas,
  alcances,
  transacciones,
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
const cerca = (a: unknown, b: number) => Math.abs(Number(a) - b) < 0.01;

// ── Línea y proveedores (permiso de facturas, no el de órdenes) ──
const soloFacturas = (p: string) => p === 'fournisseur.facture.creer';
const vendedor = { ...admin, id: 2, admin: false };
const lineas = await porLinea.buscarLineas(vendedor, 'PRUEBA', soloFacturas);
comprobar('buscar la línea por código con el permiso de facturas', lineas[0]?.id === LINEA, lineas);
const provs = await porLinea.proveedores(admin, LINEA, todo);
comprobar(
  'proveedores de la línea: 137, 140 y 141',
  JSON.stringify(provs.map((p) => p.id).sort()) === JSON.stringify([137, 140, 141]),
  provs,
);

// ── Crear con línea ──
const cabecera = { refProveedor: `FL-${process.pid}`, fecha: '2026-12-01' };
const fueraDeLinea = await error(() =>
  edicion.crear(admin, { idProveedor: 136, idLinea: LINEA, ...cabecera }, todo),
);
comprobar('proveedor que no está en la línea: rechazado', fueraDeLinea !== null, fueraDeLinea);
const creada = await edicion.crear(
  admin,
  { idProveedor: PROVEEDOR, idLinea: LINEA, ...cabecera },
  todo,
);
const [fila] = await q('SELECT erp_fk_linea, fk_soc FROM llx_facture_fourn WHERE rowid = ?', [
  creada.id,
]);
comprobar(
  'borrador creado con la línea',
  Number(fila?.erp_fk_linea) === LINEA && Number(fila?.fk_soc) === PROVEEDOR,
  fila,
);

// ── Grilla ──
const grilla = await porLinea.productos(admin, creada.id, todo);
const f = (id: number) => grilla.filas.find((x) => x.id === id);
const IDS_LINEA = [5081, 5339, 5396, 5477, 6455, 7358, 8171, 9625, 5490, 9944, 8682];
comprobar(
  'la grilla trae la línea y sus 11 productos, editable',
  grilla.linea?.id === LINEA && grilla.editable && IDS_LINEA.every((id) => f(id)?.enLinea),
  { linea: grilla.linea, editable: grilla.editable },
);
const pina = f(5081)!;
const proleche = f(5490)!;
comprobar(
  'Proleche (Compensar no la tiene): el más alto de los otros, 31200',
  !proleche.delProveedor && proleche.fuentePrecio === 'otros' && proleche.precioCompra === '31200',
  { precio: proleche.precioCompra, fuente: proleche.fuentePrecio },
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
  'guardar: 3 agregadas, sin tarifas nuevas',
  r1.agregadas === 3 && r1.tarifasNuevas === 0,
  r1,
);
const lineas1 = await q(
  `SELECT fd.rowid, fd.fk_product, fd.qty, fd.pu_ht, fd.remise_percent, fd.tva_tx, fd.rang, fd.total_ht,
          fde.rowid AS extras
     FROM llx_facture_fourn_det fd
     LEFT JOIN llx_facture_fourn_det_extrafields fde ON fde.fk_object = fd.rowid
    WHERE fd.fk_facture_fourn = ? ORDER BY fd.rang`,
  [creada.id],
);
const l = (id: number) => lineas1.find((x) => Number(x.fk_product) === id);
const tarifasDespues = await q(
  'SELECT COUNT(*) AS n FROM llx_product_fournisseur_price WHERE fk_soc = ? AND fk_product = 5490',
  [PROVEEDOR],
);
comprobar(
  'líneas con el precio de compra, el escrito y el de los otros; rang 1..3 y extrafields',
  cerca(l(5081)?.pu_ht, Number(pina.precioCompra)) &&
    cerca(l(5339)?.pu_ht, 2500) &&
    cerca(l(5490)?.pu_ht, 31200) &&
    lineas1.map((x) => Number(x.rang)).join() === '1,2,3' &&
    lineas1.every((x) => x.extras !== null),
  { lineas1, precioPina: pina.precioCompra },
);
comprobar(
  'Proleche no queda en la lista del proveedor hasta validar',
  Number(tarifasAntes[0]?.n) === 0 && Number(tarifasDespues[0]?.n) === 0,
);
const despues = await porLinea.productos(admin, creada.id, todo);
const avena = despues.filas.find((x) => x.id === 5339)!;
comprobar(
  'la grilla precarga lo facturado',
  Number(avena.enOrden?.cantidad) === 4 && Number(avena.enOrden?.precio) === 2500,
  avena.enOrden,
);

// Descuento puesto en la ficha (diálogo de la línea) y cambiar solo la cantidad: lo conserva.
const idAvena = Number(l(5339)?.rowid);
await edicion.editarLinea(admin, creada.id, idAvena, { descuento: '10' }, todo);
const r2 = await porLinea.guardar(
  admin,
  creada.id,
  {
    lineas: [
      { idProducto: 5339, cantidad: '6', precioNegociado: '2250' },
      { idProducto: 5081, cantidad: '12', precioNegociado: '6000' },
      { idProducto: 5490, cantidad: '0' },
    ],
  },
  todo,
);
comprobar('cambiar dos y quitar una', r2.cambiadas === 2 && r2.quitadas === 1, r2);
const lineas2 = await q(
  'SELECT fk_product, qty, pu_ht, remise_percent, rang FROM llx_facture_fourn_det WHERE fk_facture_fourn = ? ORDER BY rang',
  [creada.id],
);
const l2 = (id: number) => lineas2.find((x) => Number(x.fk_product) === id);
comprobar(
  'mismo precio neto: conserva precio y descuento; otro precio: sin descuento; renumeradas',
  cerca(l2(5339)?.qty, 6) &&
    cerca(l2(5339)?.pu_ht, 2500) &&
    cerca(l2(5339)?.remise_percent, 10) &&
    cerca(l2(5081)?.pu_ht, 6000) &&
    cerca(l2(5081)?.remise_percent, 0) &&
    lineas2.length === 2 &&
    lineas2.map((x) => Number(x.rang)).join() === '1,2',
  lineas2,
);
const [tot] = await q('SELECT total_ht FROM llx_facture_fourn WHERE rowid = ?', [creada.id]);
comprobar(
  'total recalculado: 6 × 2250 + 12 × 6000',
  cerca(tot?.total_ht, 6 * 2250 + 12 * 6000),
  tot,
);

const inexistente = await error(() =>
  porLinea.guardar(admin, creada.id, { lineas: [{ idProducto: 999999999, cantidad: '1' }] }, todo),
);
comprobar('producto inexistente: rechazado', inexistente !== null, inexistente);
await q('UPDATE llx_facture_fourn SET fk_statut = 1 WHERE rowid = ?', [creada.id]);
const validada = await error(() =>
  porLinea.guardar(admin, creada.id, { lineas: [{ idProducto: 5081, cantidad: '1' }] }, todo),
);
const grillaValidada = await porLinea.productos(admin, creada.id, todo);
comprobar(
  'factura validada: la grilla no es editable y no guarda',
  validada !== null && !grillaValidada.editable,
  validada,
);

console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
await pool.end();
await poolServicios.end();
borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], { env: mysqlEnv });
process.exit(fallas === 0 ? 0 : 1);
