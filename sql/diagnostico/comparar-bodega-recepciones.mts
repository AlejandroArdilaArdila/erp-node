/**
 * Comparador de Bodega (EWM) · Recepciones: setMercanciaRecibida real de
 * custom/integrosewm/class/api_bodega.class.php (por php/bodega-copia.php) contra erp-node
 * (RecepcionesBodegaService, con los permisos de producción más sql/2026-12-10_bodega-recepciones.sql),
 * cada lado en su copia. Compara lo ubicado en cada posición, los movimientos, el estado de las
 * líneas y el stock del almacén después de cada recepción.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-recepciones.mts
 *
 * Con SIN_SCRIPT=1 el usuario limitado no recibe el script nuevo (para ver que hace falta).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { UbicacionesRepositorio } =
  await import('../../libs/domain/src/bodega/ubicaciones.repositorio.js');
const { RecepcionesBodegaService } =
  await import('../../libs/domain/src/bodega/recepciones-bodega.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_rec_php';
const E = 'mercaboy_prueba_rec_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `recepciones-${process.pid}.sql`);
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
let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarLimitado();
  rmSync(join(tmpdir(), 'documentos-prueba-bodega'), { recursive: true, force: true });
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

// ── Siembra: un pasillo A con rack izquierdo (4 × 10) y derecho (3 × 5), bodega vacía ───────
const dbP0 = pool(P);
await dbP0.query('DELETE FROM llx_ewm_producto_movimiento');
await dbP0.query('DELETE FROM llx_ewm_product_ubicacion');
await dbP0.query('DELETE FROM llx_ewm_rack');
await dbP0.query('DELETE FROM llx_ewm_pasillo');
const [alm] = await q(
  dbP0,
  'SELECT rowid FROM llx_entrepot WHERE statut = 1 ORDER BY rowid LIMIT 1',
);
const ALMACEN = Number(alm?.rowid);
await dbP0.query(
  `INSERT INTO llx_ewm_pasillo (rowid, almacen_id, name, type, capacity, dataposicion, rack_i, rack_d,
     usuario_creacion, fecha_creacion, usuario_edicion, fecha_edicion, color)
   VALUES (1, ?, 'A', '', 0, '{"top":100,"left":100}', 1, 1, 1, NOW(), 1, NOW(), '#ff0000')`,
  [ALMACEN],
);
await dbP0.query(
  `INSERT INTO llx_ewm_rack (rowid, pasillo_id, niveles, estibas, capacidad, categoria, orientacion)
   VALUES (11, 1, 4, 10, 0, 1, 1), (12, 1, 3, 5, 0, 1, 2)`,
);
const [fac] = await q(
  dbP0,
  `SELECT factura_id FROM llx_ewm_bodega_inicial WHERE estado = 0
    GROUP BY factura_id HAVING COUNT(*) >= 3 ORDER BY factura_id LIMIT 1`,
);
const FACTURA = Number(fac?.factura_id);
const lineas = await q(
  dbP0,
  'SELECT rowid, producto_id, qty FROM llx_ewm_bodega_inicial WHERE factura_id = ? ORDER BY rowid',
  [FACTURA],
);
await dbP0.end();
copiar(P, E);
console.log(
  `Factura ${FACTURA}, almacén ${ALMACEN}, líneas ${lineas.map((l) => `${String(l.rowid)}:${String(l.qty)}`).join(' ')}`,
);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(
  mysqlArgs,
  mysqlEnv,
  E,
  env.SIN_SCRIPT ? [] : ['sql/2026-12-10_bodega-recepciones.sql'],
);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, dbServicios as never);
const facturas = {
  refsPorIds: async (ids: number[]) =>
    new Map(
      (await q(dbE, 'SELECT rowid, ref FROM llx_facture_fourn WHERE rowid IN (?)', [ids])).map(
        (f) => [Number(f.rowid), { ref: String(f.ref), refProveedor: '', proveedor: '' }],
      ),
    ),
};
const productos = { basicosPorIds: async () => new Map() };
const stock = { lotesPorIds: async () => new Map() };
const servicio = new RecepcionesBodegaService(
  new UbicacionesRepositorio(dbErp),
  facturas as never,
  productos as never,
  stock as never,
  transacciones,
  new Reloj(),
);
const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

const php = (o: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=UTC', '-d', 'error_reporting=0', 'sql/diagnostico/php/bodega-copia.php'],
    { env: { ...env, COPIA: P, PETICION: JSON.stringify(o) }, maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()} ${r.stdout.toString()}`);
  return (JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as { salida: unknown })
    .salida;
};
const erp = <T,>(p: Promise<T>) =>
  p.then(
    (r) => r as unknown,
    (e: { getResponse?: () => { error: string } }) => ({
      error: e.getResponse?.().error ?? String(e),
    }),
  );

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
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 2500)}\n      ERP ${jb.slice(0, 2500)}`);
  }
};

/** Lo ubicado por posición, producto y lote (sumado: el ERP clásico crea una fila por vez). */
const ubicado = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT ubicacion_id, product_id, fk_product_batch,
              JSON_EXTRACT(coordenada, '$.pasillo_id') AS pasillo,
              JSON_EXTRACT(coordenada, '$.rack_id') AS rack,
              JSON_EXTRACT(coordenada, '$.nivel') AS nivel,
              JSON_EXTRACT(coordenada, '$.estiba') AS estiba, SUM(qty) AS qty
         FROM llx_ewm_product_ubicacion
        GROUP BY ubicacion_id, product_id, fk_product_batch, pasillo, rack, nivel, estiba
        ORDER BY ubicacion_id, nivel, estiba, product_id`,
    )
  ).map((f) => Object.values(f).map((v) => (v === null ? null : Number(v))));
const filasUbicacion = async (d: Pool) =>
  Number((await q(d, 'SELECT COUNT(*) AS n FROM llx_ewm_product_ubicacion'))[0]?.n);
/** Movimientos (sin fecha: el ERP clásico la guarda en UTC). */
const movimientos = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT u.product_id, m.tipo_movimiento, SUM(m.qty) AS qty, m.ubicacion_origen_id,
              m.ubicacion_destino_id, m.fk_user
         FROM llx_ewm_producto_movimiento m
         JOIN llx_ewm_product_ubicacion u ON u.rowid = m.producto_ubicacion_id
        GROUP BY u.product_id, m.tipo_movimiento, m.ubicacion_origen_id, m.ubicacion_destino_id,
                 m.fk_user, JSON_EXTRACT(u.coordenada, '$.nivel'), JSON_EXTRACT(u.coordenada, '$.estiba')
        ORDER BY u.product_id, m.ubicacion_destino_id, qty`,
    )
  ).map((f) => Object.values(f).map((v) => (v === null ? null : Number(v))));
const estados = async (d: Pool) =>
  (
    await q(
      d,
      'SELECT rowid, estado FROM llx_ewm_bodega_inicial WHERE factura_id = ? ORDER BY rowid',
      [FACTURA],
    )
  ).map((f) => [Number(f.rowid), Number(f.estado)]);
const almacenadas = async (d: Pool) =>
  (
    await q(
      d,
      'SELECT rowid, qty_almacenado FROM llx_ewm_bodega_inicial WHERE factura_id = ? ORDER BY rowid',
      [FACTURA],
    )
  ).map((f) => [Number(f.rowid), Number(f.qty_almacenado)]);
const stockAlmacen = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT p.rowid, p.stock, ps.reel FROM llx_product p
         LEFT JOIN llx_product_stock ps ON ps.fk_product = p.rowid AND ps.fk_entrepot = ?
        WHERE p.rowid IN (?) ORDER BY p.rowid`,
      [ALMACEN, lineas.map((l) => Number(l.producto_id))],
    )
  ).map((f) => Object.values(f).map((v) => (v === null ? null : Number(v))));

const L = lineas.map((l) => ({
  id: Number(l.rowid),
  prod: Number(l.producto_id),
  qty: Number(l.qty),
}));
/** Lo ubicado en la pantalla del ERP clásico, sesión por sesión (qty_almacenado en la grilla). */
const grillaPhp = new Map(L.map((l) => [l.id, 0]));
type Asig = {
  linea: (typeof L)[number];
  rack: number;
  nivel: number;
  estiba: number;
  cantidad: number;
};
const recibir = async (asig: Asig[]) => {
  for (const a of asig) grillaPhp.set(a.linea.id, (grillaPhp.get(a.linea.id) ?? 0) + a.cantidad);
  const rPhp = php({
    funcion: 'api:setMercanciaRecibida',
    post: {
      operacionProductos: asig.map((a) => ({
        almacenId: ALMACEN,
        pasillo: 1,
        rackId: a.rack,
        nivel: a.nivel,
        estiba: a.estiba,
        productoId: a.linea.prod,
        cantidad: a.cantidad,
        numeroLote: '',
      })),
      facturaSeleccionada: FACTURA,
      dataGrilla: L.map((l) => ({
        'bi.rowid': l.id,
        'bi.qty': l.qty,
        'bi.qty_almacenado': grillaPhp.get(l.id),
      })),
      almacenId: ALMACEN,
    },
  });
  const rErp = await erp(
    servicio.recibir(admin, todo, FACTURA, {
      asignaciones: asig.map((a) => ({
        idLinea: a.linea.id,
        idRack: a.rack,
        nivel: a.nivel,
        estiba: a.estiba,
        cantidad: a.cantidad,
      })),
    }),
  );
  return { rPhp, rErp };
};
const revisar = async (nombre: string, o: { filas?: string; almacenadas?: string } = {}) => {
  comparar(`${nombre}: lo ubicado por posición`, await ubicado(dbP), await ubicado(dbE));
  comparar(`${nombre}: movimientos`, await movimientos(dbP), await movimientos(dbE));
  comparar(`${nombre}: estado de las líneas`, await estados(dbP), await estados(dbE));
  comparar(
    `${nombre}: filas de ubicación`,
    await filasUbicacion(dbP),
    await filasUbicacion(dbE),
    o.filas,
  );
  comparar(
    `${nombre}: ubicado de cada línea (qty_almacenado)`,
    await almacenadas(dbP),
    await almacenadas(dbE),
    o.almacenadas ??
      'el ERP clásico nunca guarda lo ubicado de la línea; erp-node sí (permite recibir por partes)',
  );
  comparar(
    `${nombre}: stock del almacén`,
    await stockAlmacen(dbP),
    await stockAlmacen(dbE),
    'el ERP clásico suma el stock sin movimiento de inventario; erp-node solo ubica (decisión del usuario)',
  );
};

console.log('\n1. Recepción parcial de la primera línea');
let r = await recibir([{ linea: L[0]!, rack: 11, nivel: 1, estiba: 1, cantidad: 10 }]);
comparar(
  'respuesta',
  (r.rPhp as { status: number }).status === 1,
  !('error' in (r.rErp as object)),
);
await revisar('parcial');

console.log('\n2. Segunda línea completa en dos posiciones (y del rack derecho)');
r = await recibir([
  { linea: L[1]!, rack: 11, nivel: 2, estiba: 3, cantidad: L[1]!.qty - 15 },
  { linea: L[1]!, rack: 12, nivel: 3, estiba: 5, cantidad: 15 },
]);
await revisar('completa');

console.log('\n3. Más de la primera línea en la misma posición');
r = await recibir([{ linea: L[0]!, rack: 11, nivel: 1, estiba: 1, cantidad: 5 }]);
await revisar('misma posición', {
  filas: 'el ERP clásico crea una fila nueva por recepción; erp-node suma a la del mismo producto',
});

console.log('\n4. Validaciones');
const antesP = await ubicado(dbP);
r = await recibir([{ linea: L[2]!, rack: 11, nivel: 1, estiba: 2, cantidad: L[2]!.qty + 1 }]);
comparar(
  'más de lo recibido',
  { ubicado: (await ubicado(dbP)).length > antesP.length },
  r.rErp,
  'el ERP clásico ubica más de lo recibido (solo el navegador lo revisa); erp-node lo rechaza',
);
const antesP2 = await ubicado(dbP);
r = await recibir([{ linea: L[2]!, rack: 12, nivel: 4, estiba: 1, cantidad: 1 }]);
comparar(
  'nivel fuera del rack',
  { ubicado: (await ubicado(dbP)).length > antesP2.length },
  r.rErp,
  'el ERP clásico guarda un nivel que el rack no tiene; erp-node lo rechaza',
);
r = await recibir([{ linea: L[1]!, rack: 11, nivel: 1, estiba: 3, cantidad: 1 }]);
comparar(
  'línea ya ubicada por completo',
  { ubicado: true },
  r.rErp,
  'el ERP clásico vuelve a ubicar una línea completa si llega al servidor; erp-node lo rechaza',
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
