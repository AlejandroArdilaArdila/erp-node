/**
 * Prueba de la toma física con concepto de la aplicación web (TomaWebService) sobre una COPIA de
 * mercaboy, con un usuario MySQL que tiene SELECT, los permisos que erp_node tiene hoy y los de los
 * scripts de toma física y stock (así también se prueban los GRANT). Comprueba:
 *  1. Conteo: faltante, sobrante y borrar; otro usuario no cuenta lo mismo en la misma toma; la
 *     toma del POS (sin concepto) no se mezcla; auditoría agrupada en un solo registro.
 *  2. Totales y resumen.
 *  3. Cierre: TOMA- con concepto y observación, corrección de stock con la toma como documento y
 *     causa corrección; dos cierres a la vez → uno solo.
 *  4. Anular: existencias restauradas; dos anulaciones a la vez → una sola.
 *  5. Inicializar en cero por categoría y vacía; contabilización automática → no cierra.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-toma-web.mts
 *
 * Usa las credenciales de .env y deja la copia mercaboy_prueba_toma para revisarla.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { randomBytes } = await import('node:crypto');
const { readFileSync, rmSync } = await import('node:fs');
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
const { BodegasRepositorio } =
  await import('../../libs/domain/src/inventario/bodegas.repositorio.js');
const { BodegasService } = await import('../../libs/domain/src/inventario/bodegas.service.js');
const { TrasladosRepositorio } =
  await import('../../libs/domain/src/inventario/traslados.repositorio.js');
const { TrasladosService } = await import('../../libs/domain/src/inventario/traslados.service.js');
const { MovimientosStockRepositorio } =
  await import('../../libs/domain/src/inventario/movimientos-stock.repositorio.js');
const { MovimientosStockService } =
  await import('../../libs/domain/src/inventario/movimientos-stock.service.js');
const { ConsultaStockRepositorio } =
  await import('../../libs/domain/src/inventario/consulta-stock.repositorio.js');
const { ConsultaStockService } =
  await import('../../libs/domain/src/inventario/consulta-stock.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_toma';
const USUARIO = 'erp_toma_prueba';
const CLAVE = `St-${randomBytes(12).toString('base64url')}#9x`;
const SOCKET = '/var/lib/mysql/mysql.sock';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string, base?: string) =>
  execFileSync('mysql', [...mysqlArgs, ...(base ? [base] : []), '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copia y permisos
const volcado = join(tmpdir(), `toma-${process.pid}.sql`);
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
const actuales = execFileSync(
  'mysql',
  [...mysqlArgs, '-N', '-e', "SHOW GRANTS FOR 'erp_node'@'127.0.0.1'"],
  { env: mysqlEnv },
)
  .toString()
  .split('\n')
  .filter((l) => l.includes('`mercaboy`.`'))
  .map((l) => l.trim());
const nuevos = [
  'sql/2026-11-29_toma-fisica.sql',
  'sql/2026-12-01_stock-bodegas-traslados.sql',
  'sql/2026-12-01_toma-fisica-web.sql',
].flatMap((f) =>
  readFileSync(f, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('GRANT')),
);
const permisos = [...actuales, ...nuevos]
  .map((l) =>
    l
      .replace(/`mercaboy`/g, `\`${COPIA}\``)
      .replace(/TO [`']erp_node[`']@[`']127\.0\.0\.1[`'].*$/, `TO '${USUARIO}'@'localhost';`),
  )
  .join('\n');
mysql(
  `DROP USER IF EXISTS '${USUARIO}'@'localhost'; CREATE USER '${USUARIO}'@'localhost' IDENTIFIED BY '${CLAVE}';
   GRANT SELECT ON \`${COPIA}\`.* TO '${USUARIO}'@'localhost';
   ${permisos}`,
);

// ---------------------------------------------------------------- servicios con el usuario limitado
const pool = createPool({
  socketPath: SOCKET,
  user: USUARIO,
  password: CLAVE,
  database: COPIA,
  connectionLimit: 6,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const admin = createPool({
  socketPath: SOCKET,
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(db, pool as never);
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const bodegasRepo = new BodegasRepositorio(db);
const { TomaWebRepositorio } =
  await import('../../libs/domain/src/inventario/toma-web.repositorio.js');
const { TomaWebService } = await import('../../libs/domain/src/inventario/toma-web.service.js');
const toma = new TomaWebService(
  new TomaWebRepositorio(db),
  bodegasRepo,
  new MovimientosStockService(new MovimientosStockRepositorio()),
  transacciones,
  constantes,
  new Reloj(),
);
const admin1 = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const filas = async <T,>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await admin.query(sql, params))[0] as T[];
const uno = async <T,>(sql: string, params: unknown[] = []): Promise<T> =>
  (await filas<T>(sql, params))[0] as T;
let fallas = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
const error = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    const r = e as { getStatus?: () => number; getResponse?: () => { error?: string } };
    return { status: r.getStatus?.() ?? 0, error: r.getResponse?.().error ?? String(e) };
  }
};
const stock = async (producto: number) =>
  Number(
    (
      await uno<{ r: string } | undefined>(
        'SELECT reel r FROM llx_product_stock WHERE fk_product = ? AND fk_entrepot = 2',
        [producto],
      )
    )?.r ?? 0,
  );
const otroUsuario = await uno<{ rowid: number; login: string }>(
  'SELECT rowid, login FROM llx_user WHERE rowid <> 1 ORDER BY rowid LIMIT 1',
);
const admin2 = {
  id: otroUsuario.rowid,
  login: otroUsuario.login,
  nombre: 'Otro',
  admin: true,
  entity: 1,
};
const concepto = (await toma.catalogos(admin1, todo)).conceptos[0]!;
const clave = { idAlmacen: 2, numeroToma: 1 as const, idConcepto: concepto.id };
const prods = await filas<{ id: number; reel: string }>(
  `SELECT p.rowid id, ps.reel FROM llx_product_stock ps JOIN llx_product p ON p.rowid = ps.fk_product
    WHERE ps.fk_entrepot = 2 AND ps.reel >= 5 AND COALESCE(p.tobatch, 0) = 0 AND p.fk_product_type = 0
    ORDER BY p.rowid LIMIT 6`,
);
const [A, B, C, D, E] = prods.map((p) => ({ id: p.id, reel: Number(p.reel) }));
if (!A || !B || !C || !D || !E) throw new Error('faltan productos con existencias');

// ---------------------------------------------------------------- 1. conteo
const rA = (await toma.guardarLinea(
  admin1,
  { ...clave, idProducto: A.id, cantidad: String(A.reel - 2) },
  todo,
)) as { diferencia: string };
const rB = (await toma.guardarLinea(
  admin1,
  { ...clave, idProducto: B.id, cantidad: `${B.reel + 1},5` },
  todo,
)) as { diferencia: string };
await toma.guardarLinea(admin1, { ...clave, idProducto: C.id, cantidad: '1' }, todo);
await toma.guardarLinea(admin1, { ...clave, idProducto: C.id, cantidad: null }, todo);
revisar(
  'faltante 2 y sobrante 1,5 (decimal con coma)',
  rA.diferencia === '2' && rB.diferencia === '-1.5',
  { rA, rB },
);
const otro = await error(
  toma.guardarLinea(admin2, { ...clave, idProducto: A.id, cantidad: '1' }, todo),
);
revisar(
  'otro usuario no cuenta lo mismo en la misma toma → 409',
  otro?.status === 409 && Boolean(otro.error.includes('ya fue contado')),
  otro,
);
await admin.query(
  `INSERT INTO llx_integros_tomafisica_det (idproducto, idalmacen, fk_tomafisica, numero_toma, fk_concepto,
     tomafisica, existencia, diferencia, precio_compra, fk_user, date_creation)
   VALUES (?, 2, 0, 1, 0, 3, 3, 0, 0, ?, NOW())`,
  [D.id, admin2.id],
);
const lista = await toma.productos(
  admin1,
  { clave, grilla: { cantidad: 500 }, conteo: 'con' },
  todo,
);
revisar(
  'la grilla muestra solo los conteos con concepto (no la línea del POS)',
  lista.total === 2 && lista.filas.every((f) => [A.id, B.id].includes(f.idProducto)),
  lista.filas.map((f) => f.idProducto),
);
const aud = await filas<{ cambios: string }>(
  "SELECT cambios FROM llx_integros_auditoria_cambios WHERE modulo = 'toma_fisica_conteo' AND fk_user = 1 ORDER BY rowid DESC LIMIT 1",
);
const cambiosAud = JSON.parse(aud[0]?.cambios ?? '[]') as Array<{ campo: string }>;
revisar(
  'auditoría del conteo agrupada en un registro (C contado y borrado no queda)',
  cambiosAud.length === 2,
  aud,
);

// ---------------------------------------------------------------- 2. totales y resumen
const res = await toma.resumen(admin1, clave, todo);
revisar(
  `resumen: ${res.totales.contados} contados, diferencia ${res.totales.diferencia}`,
  res.totales.contados === 2 && Number(res.totales.diferencia) === 0.5 && res.mayores.length === 2,
  res,
);
const tot = await toma.totales(admin1, { clave }, todo);
revisar(
  'totales sobre todos los productos (lo no contado como cero físico)',
  tot.contados === 2 && tot.productos > 1000,
  tot,
);

// ---------------------------------------------------------------- 3. cierre
const cierre = await toma.cerrar(admin1, { ...clave, observacion: 'Prueba web' }, todo);
const cab = await uno<{ fk_concepto: number; observacion: string }>(
  'SELECT fk_concepto, observacion FROM llx_integros_tomafisica WHERE rowid = ?',
  [cierre.id],
);
revisar(
  `cierre ${cierre.ref}: 2 líneas, 2 movimientos, concepto y observación`,
  cierre.ref === 'TOMA-0000002' &&
    cierre.lineas === 2 &&
    cierre.movimientos === 2 &&
    Number(cab.fk_concepto) === concepto.id &&
    cab.observacion === 'Prueba web',
  { cierre, cab },
);
revisar(
  'existencias: A −2 y B +1,5',
  (await stock(A.id)) === A.reel - 2 && (await stock(B.id)) === B.reel + 1.5,
  {
    A: await stock(A.id),
    B: await stock(B.id),
  },
);
const movs = await filas<{ origintype: string; fk_origin: number; causa: string }>(
  `SELECT m.origintype, m.fk_origin, ef.tipo_causa causa FROM llx_stock_mouvement m
     LEFT JOIN llx_stock_mouvement_extrafields ef ON ef.fk_object = m.rowid WHERE m.inventorycode = ?`,
  [cierre.ref],
);
revisar(
  'movimientos con la toma como documento y causa corrección (cada uno el suyo)',
  movs.length === 2 &&
    movs.every(
      (m) =>
        m.origintype === 'tomafisica' &&
        Number(m.fk_origin) === cierre.id &&
        m.causa === 'correccion',
    ),
  movs,
);
revisar(
  'la línea del POS sigue en curso (no se cerró con la web)',
  Boolean(
    await uno(
      'SELECT 1 AS x FROM llx_integros_tomafisica_det WHERE idproducto = ? AND fk_concepto = 0 AND fk_tomafisica = 0',
      [D.id],
    ),
  ),
);
const vacio = await error(toma.cerrar(admin1, clave, todo));
revisar('cerrar de nuevo sin conteos → 409', vacio?.status === 409, vacio);
await toma.guardarLinea(admin1, { ...clave, idProducto: E.id, cantidad: '0' }, todo);
const dobles = await Promise.allSettled([
  toma.cerrar(admin1, clave, todo),
  toma.cerrar(admin1, clave, todo),
]);
revisar(
  'dos cierres a la vez: uno solo',
  dobles.filter((x) => x.status === 'fulfilled').length === 1,
  dobles.map((x) => x.status),
);

// ---------------------------------------------------------------- 4. historial y anular
const h = await toma.historial(admin1, { cantidad: 10 }, todo);
const d = await toma.detalle(admin1, cierre.id, todo);
revisar(
  `historial (${h.total}) y detalle (${d.lineas.length} líneas)`,
  h.total === 3 && d.lineas.length === 2 && d.concepto === concepto.nombre,
  h.filas.map((f) => f.ref),
);
const anul = await Promise.allSettled([
  toma.anular(admin1, cierre.id, todo),
  toma.anular(admin1, cierre.id, todo),
]);
revisar(
  'dos anulaciones a la vez: una sola; existencias restauradas',
  anul.filter((x) => x.status === 'fulfilled').length === 1 &&
    (await stock(A.id)) === A.reel &&
    (await stock(B.id)) === B.reel,
  { a: anul.map((x) => x.status), A: await stock(A.id), B: await stock(B.id) },
);

// ---------------------------------------------------------------- 5. inicializar y contabilización
const cat = await uno<{ fk_categorie: number; n: number }>(
  `SELECT cp.fk_categorie, COUNT(*) n FROM llx_categorie_product cp JOIN llx_product p ON p.rowid = cp.fk_product
    WHERE p.fk_product_type = 0 GROUP BY cp.fk_categorie ORDER BY n DESC LIMIT 1`,
);
const clave2 = { ...clave, numeroToma: 2 as const };
const cero = await toma.inicializar(
  admin1,
  { ...clave2, categorias: [cat.fk_categorie], enCero: true },
  todo,
);
revisar(
  `inicializar en cero la categoría: ${cero.lineas} productos`,
  cero.lineas === Number(cat.n),
  { cero, cat },
);
const pend = await error(
  toma.guardarLinea(admin1, { ...clave, idProducto: A.id, cantidad: '1' }, todo),
);
revisar('con la Toma 2 pendiente no se cuenta en la Toma 1 → 409', pend?.status === 409, pend);
const vaciada = await toma.inicializar(admin1, clave2, todo);
revisar('inicializar vacía la Toma 2', vaciada.lineas === Number(cat.n), vaciada);
await admin.query(
  "INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('INTEGROS_STOCK_CONTABILIZAR_AUTO', 1, '1', 'chaine', 0)",
);
await toma.guardarLinea(admin1, { ...clave, idProducto: A.id, cantidad: '1' }, todo);
const auto = await error(toma.cerrar(admin1, clave, todo));
revisar(
  'con contabilización automática no se cierra en la web → 409',
  auto?.status === 409 && Boolean(auto.error.includes('Dolibarr')),
  auto,
);

await pool.end();
await admin.end();
mysql(`DROP USER IF EXISTS '${USUARIO}'@'localhost'`);
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
