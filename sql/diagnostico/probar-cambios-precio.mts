/**
 * Sonda de la lista de cambios de precio (CambiosPrecioService, pantalla Precios de integros) sobre
 * una COPIA de mercaboy, con los permisos de producción de erp_node (usuario limitado):
 *   C1  consulta: total sin filtro = filas en estado 1/2 de la empresa; con «pendientes de
 *       etiquetar» = las que no están en 'Etiquetado'; la compra nueva de una fila es el último
 *       precio de proveedor con su descuento (RankedPrices rn = 1 de integros).
 *   C2  confirmar una propuesta de compra con su precio: el producto queda con ese precio (con el
 *       redondeo de integros), una fila nueva en product_price, ninguna nueva en la lista, la fila
 *       en estado 3 y aviso «precio» a los POS.
 *   C3  confirmarla otra vez: rechazada.
 *   C4  confirmar otra con el precio corregido: queda ese precio en el producto y en la fila.
 *   C5  descartar: estado 4; descartar otra vez, rechazado.
 *   C6  etiquetado: queda 'Etiquetado' y la consulta con ese filtro la trae.
 * Borra la copia y el usuario limitado al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-cambios-precio.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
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
const { FichaProductoRepositorio } =
  await import('../../libs/domain/src/productos/ficha-producto.repositorio.js');
const { FichaProductoService } =
  await import('../../libs/domain/src/productos/ficha-producto.service.js');
const { CambiosPrecioRepositorio } =
  await import('../../libs/domain/src/productos/cambios-precio.repositorio.js');
const { CambiosPrecioService } =
  await import('../../libs/domain/src/productos/cambios-precio.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_cambiosprecio';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
let limitadoUsuario: string | null = null;
process.on('exit', () => {
  try {
    if (limitadoUsuario) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitadoUsuario);
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  } catch {
    console.error(`No se pudo borrar ${COPIA}: bórrela a mano.`);
  }
});
const volcado = join(tmpdir(), `cambiosprecio-${process.pid}.sql`);
try {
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
} finally {
  rmSync(volcado, { force: true });
}
const sql = (consulta: string): string[][] =>
  execFileSync('mysql', [...mysqlArgs, COPIA, '-N', '-e', consulta], { env: mysqlEnv })
    .toString()
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
const valor = (consulta: string) => sql(consulta)[0]?.[0] ?? '';

let fallas = 0;
const ok = (nombre: string, cond: boolean, detalle = '') => {
  console.log(`${cond ? '✓' : '✗'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
  if (!cond) fallas++;
};

const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
limitadoUsuario = limitado.usuario;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: limitado.usuario,
  password: limitado.clave,
  database: COPIA,
  connectionLimit: 6,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(db, pool as never);
const avisos: Array<{ tipo?: string }> = [];
const fichas = new FichaProductoService(
  new FichaProductoRepositorio(db),
  transacciones,
  new ConstantesService(new ConstantesRepositorio(db)),
  { avisar: (a: { tipo?: string }) => avisos.push(a) } as never,
  new Reloj(),
);
const servicio = new CambiosPrecioService(new CambiosPrecioRepositorio(db), fichas, transacciones);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const consulta = (filtros: unknown[] = []) =>
  servicio.consultar(actor, { desde: 0, cantidad: 500, orden: null, filtros });
const rechazo = async (nombre: string, f: () => Promise<unknown>, texto: string) => {
  try {
    await f();
    ok(nombre, false, 'no se rechazó');
  } catch (e) {
    const m = JSON.stringify((e as { response?: unknown }).response ?? (e as Error).message);
    ok(nombre, m.includes(texto), m);
  }
};

try {
  // ── C1 ──────────────────────────────────────────────────────────────────
  const todas = await consulta();
  ok(
    'C1 total sin filtro',
    todas.total ===
      Number(
        valor(
          'SELECT COUNT(*) FROM llx_integros_productos_precios WHERE estado NOT IN (3,4) AND entity = 1',
        ),
      ),
    String(todas.total),
  );
  const pendientes = await consulta([{ campo: 'etiquetado', operador: 'igual', valores: ['0'] }]);
  ok(
    'C1 pendientes de etiquetar',
    pendientes.total ===
      Number(
        valor(`SELECT COUNT(*) FROM llx_integros_productos_precios WHERE estado NOT IN (3,4) AND entity = 1
                 AND (etiquetado IS NULL OR etiquetado <> 'Etiquetado')`),
      ),
    String(pendientes.total),
  );
  const deCompra = todas.filas.filter((f) => f.idFacturaCompra !== null);
  const muestra = deCompra[0];
  if (!muestra || deCompra.length < 3) throw new Error('No hay propuestas de compra en la copia');
  const rn1 =
    valor(`SELECT ROUND(unitprice * (1 - COALESCE(remise_percent,0)/100), 4) FROM llx_product_fournisseur_price
      WHERE fk_product = ${muestra.idProducto} ORDER BY datec DESC, rowid DESC LIMIT 1`);
  ok(
    'C1 compra nueva = último precio de proveedor',
    Number(rn1) === Number(muestra.compraNueva),
    `${rn1} / ${muestra.compraNueva}`,
  );
  ok('C1 origen de la propuesta', muestra.origen.startsWith('Factura '), muestra.origen);

  // ── C2 ──────────────────────────────────────────────────────────────────
  const [a, b, c] = deCompra;
  const ppAntes = Number(
    valor(`SELECT COUNT(*) FROM llx_product_price WHERE fk_product = ${a.idProducto}`),
  );
  const ippAntes = Number(valor('SELECT COUNT(*) FROM llx_integros_productos_precios'));
  const r2 = await servicio.confirmar(actor, a.id, {});
  const prod = sql(
    `SELECT ROUND(price_ttc, 2), ROUND(price_min_ttc, 2) FROM llx_product WHERE rowid = ${a.idProducto}`,
  )[0];
  ok(
    'C2 precio del producto',
    Number(prod?.[0]) === Number(r2.precio),
    `${prod?.[0]} / ${r2.precio} (propuesto ${a.ventaNueva})`,
  );
  ok('C2 mínimo no supera el precio', Number(prod?.[1]) <= Number(prod?.[0]), String(prod?.[1]));
  ok(
    'C2 historial de Dolibarr',
    Number(valor(`SELECT COUNT(*) FROM llx_product_price WHERE fk_product = ${a.idProducto}`)) ===
      ppAntes + (r2.cambio ? 1 : 0),
    String(r2.cambio),
  );
  ok(
    'C2 sin fila nueva en la lista',
    Number(valor('SELECT COUNT(*) FROM llx_integros_productos_precios')) === ippAntes,
  );
  ok(
    'C2 fila confirmada',
    valor(`SELECT estado FROM llx_integros_productos_precios WHERE rowid = ${a.id}`) === '3',
  );
  ok('C2 aviso a los POS', !r2.cambio || avisos.length > 0, JSON.stringify(avisos.at(-1) ?? null));

  // ── C3 ──────────────────────────────────────────────────────────────────
  await rechazo(
    'C3 confirmar otra vez',
    () => servicio.confirmar(actor, a.id, {}),
    'ya fue confirmado',
  );

  // ── C4 ──────────────────────────────────────────────────────────────────
  const corregido = String(Math.round(Number(b.ventaNueva) + 1000));
  const r4 = await servicio.confirmar(actor, b.id, { precioVenta: corregido });
  ok(
    'C4 precio corregido',
    Number(valor(`SELECT ROUND(price_ttc, 2) FROM llx_product WHERE rowid = ${b.idProducto}`)) ===
      Number(r4.precio) &&
      Number(
        valor(
          `SELECT ROUND(precio_venta, 2) FROM llx_integros_productos_precios WHERE rowid = ${b.id}`,
        ),
      ) === Number(r4.precio),
    `${corregido} → ${r4.precio}`,
  );

  // ── C5 ──────────────────────────────────────────────────────────────────
  await servicio.descartar(actor, c.id);
  ok(
    'C5 descartada',
    valor(`SELECT estado FROM llx_integros_productos_precios WHERE rowid = ${c.id}`) === '4',
  );
  await rechazo('C5 descartar otra vez', () => servicio.descartar(actor, c.id), 'descartado');

  // ── C6 ──────────────────────────────────────────────────────────────────
  const d = deCompra[3] ?? todas.filas.find((f) => ![a.id, b.id, c.id].includes(f.id));
  if (!d) throw new Error('No hay otra fila para el etiquetado');
  await servicio.etiquetado(actor, d.id, { etiquetado: true });
  ok(
    'C6 etiquetado',
    valor(`SELECT etiquetado FROM llx_integros_productos_precios WHERE rowid = ${d.id}`) ===
      'Etiquetado',
  );
  const etiquetados = await consulta([{ campo: 'etiquetado', operador: 'igual', valores: ['1'] }]);
  ok(
    'C6 filtro de etiquetados',
    etiquetados.filas.some((f) => f.id === d.id && f.etiquetado),
  );
} finally {
  await pool.end();
}
console.log(fallas ? `\n${fallas} fallas` : '\nSonda OK');
process.exitCode = fallas ? 1 : 0;
