/**
 * Prueba de la ficha de bodega y los traslados internos de la aplicación web (BodegasService,
 * TrasladosService) sobre una COPIA de mercaboy, con un usuario MySQL que tiene SELECT, los
 * permisos que erp_node tiene hoy y los de los scripts de terceros y de stock (así también se
 * prueban los GRANT). Comprueba:
 *  1. Crear bodega hija, referencia repetida → 409, padre en ciclo → 400, auditoría.
 *  2. Centro de costos (MAIN_INFO_COSTCENTER encendido en la copia): sin centros se crea y se
 *     vincula; con centros ya existentes se avisa y no se toca nada.
 *  3. Traslado: existencias de origen y destino, total del producto y PMP sin cambio, dos
 *     movimientos con TRAS- como código y documento de origen, detalle y auditoría.
 *  4. Más de lo que hay → 409 sin escribir nada (STOCK_DISALLOW_NEGATIVE_TRANSFER).
 *  5. Concurrencia: dos traslados a la vez que juntos superan las existencias → pasa uno solo y
 *     el origen nunca queda negativo; consecutivos correlativos.
 *  6. Historial y detalle.
 *  7. Anular: sin existencias en el destino → 409; en cadena devuelve todo al origen; dos
 *     anulaciones a la vez del mismo traslado → una sola devuelve.
 *  8. Kárdex: saldo final igual a las existencias de la bodega y al total del producto.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-bodegas-traslados.mts
 *
 * Usa las credenciales de .env y deja la copia mercaboy_prueba_stock para revisarla.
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
const COPIA = 'mercaboy_prueba_stock';
const USUARIO = 'erp_stock_prueba';
const CLAVE = `St-${randomBytes(12).toString('base64url')}#9x`;
const SOCKET = '/var/lib/mysql/mysql.sock';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string, base?: string) =>
  execFileSync('mysql', [...mysqlArgs, ...(base ? [base] : []), '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copia y permisos
const volcado = join(tmpdir(), `stock-${process.pid}.sql`);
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
  'sql/2026-12-01_ficha-terceros-web.sql',
  'sql/2026-12-01_stock-bodegas-traslados.sql',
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
const bodegas = new BodegasService(bodegasRepo, transacciones, constantes, new Reloj());
const traslados = new TrasladosService(
  new TrasladosRepositorio(db),
  bodegasRepo,
  new MovimientosStockService(new MovimientosStockRepositorio()),
  transacciones,
  constantes,
  new Reloj(),
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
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
const stock = async (producto: number, bodega: number) =>
  Number(
    (
      await uno<{ r: string } | undefined>(
        'SELECT reel r FROM llx_product_stock WHERE fk_product = ? AND fk_entrepot = ?',
        [producto, bodega],
      )
    )?.r ?? 0,
  );

// ---------------------------------------------------------------- 1. bodegas
const norte = await bodegas.crear(actor, {
  ref: 'Bodega Norte',
  lugar: 'Norte',
  idPadre: 2,
  estado: 1,
  ciudad: 'Bogotá',
});
revisar(
  'crear bodega hija de Bodega Principal',
  norte.padre === 'Bodega Principal' && norte.ciudad === 'Bogotá' && norte.aviso === null,
  norte,
);
const audB = await uno<{ cambios: string } | undefined>(
  "SELECT cambios FROM llx_integros_auditoria_cambios WHERE modulo = 'almacenes' AND fk_element = ?",
  [norte.id],
);
revisar('auditoría de la bodega nueva', Boolean(audB?.cambios.includes('Almacén padre')), audB);
const rep = await error(bodegas.crear(actor, { ref: 'bodega norte' }));
revisar('referencia repetida → 409', rep?.status === 409, rep);
const ciclo = await error(
  bodegas.actualizar(actor, 2, { ref: 'Bodega Principal', idPadre: norte.id, estado: 1 }),
);
revisar('la principal no puede ser hija de su hija → 400', ciclo?.status === 400, ciclo);

// ---------------------------------------------------------------- 2. centros de costos
await admin.query("UPDATE llx_const SET value = '1' WHERE name = 'MAIN_INFO_COSTCENTER'");
const sur = await bodegas.crear(actor, { ref: 'Bodega Sur', estado: 1 });
const ccSur = await uno<{ titulo: string } | undefined>(
  'SELECT cc.titulo FROM llx_entrepot_extrafields ee JOIN llx_integros_centros_costos cc ON cc.rowid = ee.fk_centro_costos WHERE ee.fk_object = ?',
  [sur.id],
);
revisar('sin centros de costos: se crea uno para la bodega', ccSur?.titulo === 'Bodega Sur', ccSur);
const este = await bodegas.crear(actor, { ref: 'Bodega Este', estado: 1 });
revisar(
  'con centros ya existentes: no se crea y se avisa',
  Boolean(este.aviso) && este.idCentroCostos === null,
  este,
);
await admin.query("UPDATE llx_const SET value = '0' WHERE name = 'MAIN_INFO_COSTCENTER'");

// ---------------------------------------------------------------- 3. traslado
const prod = await uno<{ id: number; reel: string; pmp: string; stock: string }>(
  `SELECT p.rowid id, ps.reel, p.pmp, p.stock FROM llx_product_stock ps
     JOIN llx_product p ON p.rowid = ps.fk_product
    WHERE ps.fk_entrepot = 2 AND ps.reel >= 10 AND p.pmp > 0 AND COALESCE(p.tobatch, 0) = 0
    ORDER BY p.rowid LIMIT 1`,
);
const prod2 = await uno<{ id: number }>(
  `SELECT p.rowid id FROM llx_product_stock ps JOIN llx_product p ON p.rowid = ps.fk_product
    WHERE ps.fk_entrepot = 2 AND ps.reel >= 10 AND COALESCE(p.tobatch, 0) = 0 AND p.rowid > ?
    ORDER BY p.rowid LIMIT 1`,
  [prod.id],
);
const antes2 = await stock(prod.id, 2);
const hecho = await traslados.trasladar(actor, {
  origen: 2,
  destino: norte.id,
  nota: 'Surtido de prueba',
  // En desorden y con el primero repetido: se suman y se bloquean por id.
  lineas: [
    { idProducto: prod2.id, cantidad: '1' },
    { idProducto: prod.id, cantidad: '2,5' },
    { idProducto: prod.id, cantidad: 0.5 },
  ],
});
const despues = await uno<{ pmp: string; stock: string }>(
  'SELECT pmp, stock FROM llx_product WHERE rowid = ?',
  [prod.id],
);
revisar(
  `traslado ${hecho.ref}: 2 productos, 4 unidades`,
  hecho.ref === 'TRAS-0000001' && hecho.productos === 2 && Number(hecho.unidades) === 4,
  hecho,
);
revisar(
  'existencias: origen −3, destino +3; total y PMP del producto sin cambio',
  (await stock(prod.id, 2)) === antes2 - 3 &&
    (await stock(prod.id, norte.id)) === 3 &&
    Number(despues.stock) === Number(prod.stock) &&
    Math.abs(Number(despues.pmp) - Number(prod.pmp)) < 0.0001,
  { despues, prod },
);
const movs = await filas<{
  value: string;
  type_mouvement: number;
  inventorycode: string;
  origintype: string;
  fk_origin: number;
  causa: string | null;
}>(
  `SELECT m.value, m.type_mouvement, m.inventorycode, m.origintype, m.fk_origin, ef.tipo_causa causa
     FROM llx_stock_mouvement m LEFT JOIN llx_stock_mouvement_extrafields ef ON ef.fk_object = m.rowid
    WHERE m.fk_product = ? AND m.inventorycode = ? ORDER BY m.rowid`,
  [prod.id, hecho.ref],
);
revisar(
  'movimientos: salida y entrada con TRAS- y el traslado como documento, sin causa propia',
  movs.length === 2 &&
    Number(movs[0]!.value) === -3 &&
    Number(movs[1]!.value) === 3 &&
    movs.every(
      (m) =>
        m.origintype === 'trasladointerno' && Number(m.fk_origin) === hecho.id && m.causa === null,
    ),
  movs,
);
const audT = await uno<{ cambios: string } | undefined>(
  "SELECT cambios FROM llx_integros_auditoria_cambios WHERE modulo = 'traslados' AND fk_element = ?",
  [hecho.id],
);
revisar(
  'auditoría del traslado con sus líneas',
  Boolean(audT?.cambios.includes('Cantidad: 3')),
  audT,
);

// ---------------------------------------------------------------- 4. más de lo que hay
const nMov = await uno<{ n: number }>('SELECT COUNT(*) n FROM llx_stock_mouvement');
const demas = await error(
  traslados.trasladar(actor, {
    origen: norte.id,
    destino: 2,
    lineas: [{ idProducto: prod.id, cantidad: 4 }],
  }),
);
const nMov2 = await uno<{ n: number }>('SELECT COUNT(*) n FROM llx_stock_mouvement');
revisar(
  'trasladar más de lo que hay → 409 sin escribir nada',
  demas?.status === 409 &&
    Number(nMov.n) === Number(nMov2.n) &&
    Boolean(demas.error.includes('solo tiene 3')),
  demas,
);

// ---------------------------------------------------------------- 5. concurrencia
const a = traslados.trasladar(actor, {
  origen: norte.id,
  destino: sur.id,
  lineas: [{ idProducto: prod.id, cantidad: 2 }],
});
const b = traslados.trasladar(actor, {
  origen: norte.id,
  destino: este.id,
  lineas: [{ idProducto: prod.id, cantidad: 2 }],
});
const r = await Promise.allSettled([a, b]);
const bien = r.filter((x) => x.status === 'fulfilled');
revisar(
  'dos traslados a la vez por 2 + 2 con 3 en el origen: pasa uno solo',
  bien.length === 1 && (await stock(prod.id, norte.id)) === 1,
  { r: r.map((x) => x.status), norte: await stock(prod.id, norte.id) },
);
revisar(
  'consecutivo correlativo',
  (bien[0] as PromiseFulfilledResult<{ ref: string }>).value.ref === 'TRAS-0000002',
  bien[0],
);

// ---------------------------------------------------------------- 6. historial, detalle, cerrada
const h = await traslados.historial(1, { cantidad: 10 });
const d = await traslados.detalle(actor, hecho.id);
revisar(
  `historial (${h.total}) y detalle con ${d.lineas.length} líneas`,
  h.total === 2 && d.lineas.length === 2 && d.origen === 'Bodega Principal',
  { h: h.filas.map((f) => f.ref), d },
);
await bodegas.actualizar(actor, este.id, { ref: 'Bodega Este', estado: 0 });
const cerrada = await error(
  traslados.trasladar(actor, {
    origen: 2,
    destino: este.id,
    lineas: [{ idProducto: prod.id, cantidad: 1 }],
  }),
);
revisar('a una bodega cerrada → 400', cerrada?.status === 400, cerrada);

// ---------------------------------------------------------------- 7. anular
const ganador = (bien[0] as PromiseFulfilledResult<{ id: number; ref: string }>).value;
const sinStock = await error(traslados.anular(actor, hecho.id));
revisar(
  `anular ${hecho.ref} con solo 1 en Bodega Norte → 409`,
  sinStock?.status === 409 && Boolean(sinStock.error.includes('ya no tiene 3')),
  sinStock,
);
const dobles = await Promise.allSettled([
  traslados.anular(actor, ganador.id),
  traslados.anular(actor, ganador.id),
]);
revisar(
  'dos anulaciones a la vez del mismo traslado: una sola devuelve',
  dobles.filter((x) => x.status === 'fulfilled').length === 1 &&
    (await stock(prod.id, norte.id)) === 3,
  { d: dobles.map((x) => x.status), norte: await stock(prod.id, norte.id) },
);
await traslados.anular(actor, hecho.id);
const devueltos = await uno<{ estado: string; fk_user_anula: number }>(
  'SELECT estado, fk_user_anula FROM llx_integros_traslado WHERE rowid = ?',
  [hecho.id],
);
revisar(
  'anulado en cadena: el origen vuelve a lo de antes y el destino queda en cero',
  devueltos.estado === 'anulado' &&
    Number(devueltos.fk_user_anula) === 1 &&
    (await stock(prod.id, 2)) === antes2 &&
    (await stock(prod.id, norte.id)) === 0,
  { devueltos, origen: await stock(prod.id, 2), antes2 },
);
const yaAnulado = await error(traslados.anular(actor, hecho.id));
revisar('anular de nuevo → 409', yaAnulado?.status === 409, yaAnulado);

// ---------------------------------------------------------------- 8. kárdex
const consulta = new ConsultaStockService(new ConsultaStockRepositorio(db));
const k = await consulta.kardex(1, { producto: String(prod.id), bodega: '2' });
const kTodo = await consulta.kardex(1, { producto: String(prod.id) });
const total = await uno<{ stock: string }>('SELECT stock FROM llx_product WHERE rowid = ?', [
  prod.id,
]);
revisar(
  `kárdex: saldo de Bodega Principal ${k.saldoFinal.cantidad} = existencias; total ${kTodo.saldoFinal.cantidad} = stock del producto`,
  Number(k.saldoFinal.cantidad) === (await stock(prod.id, 2)) &&
    Number(kTodo.saldoFinal.cantidad) === Number(total.stock),
  { k: k.saldoFinal, kTodo: kTodo.saldoFinal, total },
);
const kPeriodo = await consulta.kardex(1, { producto: String(prod.id), desde: '2099-01-01' });
revisar(
  'kárdex desde una fecha futura: todo queda en el saldo inicial',
  kPeriodo.renglones.length === 0 && kPeriodo.saldoInicial.cantidad === kTodo.saldoFinal.cantidad,
  kPeriodo.saldoInicial,
);

await pool.end();
await admin.end();
mysql(`DROP USER IF EXISTS '${USUARIO}'@'localhost'`);
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
