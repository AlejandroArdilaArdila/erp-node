/**
 * Comparador de Bodega (EWM) · Salidas: setMercanciaDespachada y getRemisiones reales de
 * custom/integrosewm/class/api_bodega.class.php (por php/bodega-copia.php, que le da el cuerpo por
 * php://input) contra erp-node (SalidasBodegaService, con los permisos de producción más los scripts
 * de bodega), cada lado en su copia. Compara lo ubicado, los movimientos y el estado de la remisión.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-salidas.mts
 *
 * No hay script nuevo: usa los permisos de sql/2026-12-10_bodega-recepciones.sql.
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
const { SalidasBodegaService } =
  await import('../../libs/domain/src/bodega/salidas-bodega.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_sal_php';
const E = 'mercaboy_prueba_sal_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `salidas-${process.pid}.sql`);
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

// ── Siembra: pasillo A (rack 11) con producto en tres posiciones, stock, un lote y remisiones ──
const dbP0 = pool(P);
await dbP0.query('DELETE FROM llx_ewm_producto_movimiento');
await dbP0.query('DELETE FROM llx_ewm_product_ubicacion');
await dbP0.query('DELETE FROM llx_ewm_rack');
await dbP0.query('DELETE FROM llx_ewm_pasillo');
const ALM1 = Number(
  (await q(dbP0, 'SELECT rowid FROM llx_entrepot ORDER BY statut DESC, rowid LIMIT 1'))[0]?.rowid,
);
await dbP0.query(
  `INSERT INTO llx_ewm_pasillo (rowid, almacen_id, name, type, capacity, dataposicion, rack_i, rack_d,
     usuario_creacion, fecha_creacion, usuario_edicion, fecha_edicion, color)
   VALUES (1, ?, 'A', '', 0, '{}', 1, 0, 1, NOW(), 1, NOW(), '#ff0000')`,
  [ALM1],
);
await dbP0.query(
  `INSERT INTO llx_ewm_rack (rowid, pasillo_id, niveles, estibas, capacidad, categoria, orientacion)
   VALUES (11, 1, 4, 10, 0, 1, 1)`,
);
const prods = await q(
  dbP0,
  'SELECT rowid FROM llx_product WHERE fk_product_type = 0 ORDER BY rowid LIMIT 2',
);
const [P1, P2] = prods.map((p) => Number(p.rowid));
for (const prod of [P1, P2]) {
  await dbP0.query(
    `INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel) VALUES (?, ?, 100)
     ON DUPLICATE KEY UPDATE reel = 100`,
    [prod, ALM1],
  );
}
const ps2 = Number(
  (
    await q(dbP0, 'SELECT rowid FROM llx_product_stock WHERE fk_product = ? AND fk_entrepot = ?', [
      P2,
      ALM1,
    ])
  )[0]?.rowid,
);
await dbP0.query(
  `INSERT INTO llx_product_batch (rowid, fk_product_stock, batch, qty) VALUES (900, ?, 'L-PRU', 50)`,
  [ps2],
);
const coord = (nivel: number, estiba: number) =>
  JSON.stringify({ pasillo_id: 1, rack_id: 11, nivel, estiba });
await dbP0.query(
  `INSERT INTO llx_ewm_product_ubicacion (rowid, product_id, ubicacion_id, qty, fecha_asignacion, coordenada, fk_product_batch)
   VALUES (1, ?, 11, 5, NOW(), ?, NULL), (2, ?, 11, 5, NOW(), ?, NULL), (3, ?, 11, 6, NOW(), ?, 900)`,
  [P1, coord(1, 1), P1, coord(1, 2), P2, coord(2, 1)],
);
const SOC = Number(
  (await q(dbP0, 'SELECT rowid FROM llx_societe ORDER BY rowid LIMIT 1'))[0]?.rowid,
);
await dbP0.query('DELETE FROM llx_integros_remisiondet WHERE fk_remision BETWEEN 9001 AND 9005');
await dbP0.query('DELETE FROM llx_integros_remision WHERE rowid BETWEEN 9001 AND 9005');
for (const [id, statut] of [
  [9001, 1],
  [9002, 1],
  [9003, 1],
  [9004, 2],
  [9005, 0],
]) {
  await dbP0.query(
    `INSERT INTO llx_integros_remision (rowid, ref, fk_soc, entity, fk_statut, estado, datef)
     VALUES (?, ?, ?, 1, ?, 0, '2026-12-10')`,
    [id, `RMPRU-${id}`, SOC, statut],
  );
}
await dbP0.query(
  `INSERT INTO llx_integros_remisiondet (rowid, fk_remision, fk_product, qty, product_type, rang, detalle_lotes)
   VALUES (91, 9001, ?, 7, 0, 1, NULL), (92, 9002, ?, 4, 0, 1, '[{"loteId":900,"cantidad":4}]'),
          (93, 9003, ?, 3, 0, 1, NULL), (94, 9004, ?, 10, 0, 1, NULL), (95, 9005, ?, 1, 0, 1, NULL)`,
  [P1, P2, P1, P1, P1],
);
await dbP0.end();
copiar(P, E);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, [
  'sql/2026-12-10_bodega-diseno.sql',
  'sql/2026-12-10_bodega-recepciones.sql',
]);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(dbErp, dbServicios as never);
const servicio = new SalidasBodegaService(
  new UbicacionesRepositorio(dbErp),
  { basicosPorIds: async () => new Map() } as never,
  { lotesPorIds: async () => new Map() } as never,
  { refsPorIds: async () => new Map() } as never,
  { nombresPorIds: async () => new Map() } as never,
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
    .salida as { status: number; error?: string; message?: string };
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

/** Lo ubicado por posición, producto y lote (sumado). */
const ubicado = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT ubicacion_id, product_id, fk_product_batch,
              JSON_EXTRACT(coordenada, '$.pasillo_id') AS pasillo,
              JSON_EXTRACT(coordenada, '$.nivel') AS nivel,
              JSON_EXTRACT(coordenada, '$.estiba') AS estiba, SUM(qty) AS qty
         FROM llx_ewm_product_ubicacion
        GROUP BY ubicacion_id, product_id, fk_product_batch, pasillo, nivel, estiba
        ORDER BY ubicacion_id, nivel, estiba, product_id`,
    )
  ).map((f) => Object.values(f).map((v) => (v === null ? null : Number(v))));
/** Movimientos (sin fecha: el ERP clásico la guarda en UTC). */
const movimientos = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT u.product_id, m.tipo_movimiento, m.qty, m.ubicacion_origen_id, m.ubicacion_destino_id,
              JSON_EXTRACT(u.coordenada, '$.nivel') AS nivel,
              JSON_EXTRACT(u.coordenada, '$.estiba') AS estiba, m.fk_user
         FROM llx_ewm_producto_movimiento m
         JOIN llx_ewm_product_ubicacion u ON u.rowid = m.producto_ubicacion_id
        ORDER BY m.rowid`,
    )
  ).map((f) => Object.values(f).map((v) => (v === null ? null : Number(v))));

const estadoRemisiones = async (d: Pool) =>
  (
    await q(
      d,
      'SELECT rowid, estado FROM llx_integros_remision WHERE rowid BETWEEN 9001 AND 9005 ORDER BY rowid',
    )
  ).map((f) => [Number(f.rowid), Number(f.estado)]);
const stockAlmacen = async (d: Pool) =>
  (
    await q(
      d,
      `SELECT ps.fk_product, ps.reel, (SELECT qty FROM llx_product_batch WHERE rowid = 900) AS lote
         FROM llx_product_stock ps WHERE ps.fk_entrepot = ? AND ps.fk_product IN (?, ?) ORDER BY ps.fk_product`,
      [ALM1, P1, P2],
    )
  ).map((f) => Object.values(f).map(Number));

type Toma = {
  linea: number;
  lote: number | null;
  producto: number;
  ubicacion: number;
  cantidad: number;
};
const despachar = async (remision: number, tomas: Toma[]) => {
  const rPhp = php({
    funcion: 'api:setMercanciaDespachada',
    cuerpo: {
      remisionId: remision,
      operaciones: tomas.map((t) => ({
        idUbicacion: t.ubicacion,
        cantidadSalida: t.cantidad,
        loteId: t.lote,
        productoId: t.producto,
      })),
    },
  });
  const rErp = await erp(
    servicio.despachar(admin, todo, remision, {
      tomas: tomas.map((t) => ({
        clave: `${t.linea}-${t.lote ?? 0}`,
        idUbicacion: t.ubicacion,
        cantidad: t.cantidad,
      })),
    }),
  );
  return {
    php: rPhp?.status === 1,
    erp: !(rErp && typeof rErp === 'object' && 'error' in rErp),
    rErp,
  };
};
const revisar = async (nombre: string) => {
  comparar(`${nombre}: lo ubicado por posición`, await ubicado(dbP), await ubicado(dbE));
  comparar(`${nombre}: movimientos`, await movimientos(dbP), await movimientos(dbE));
  comparar(
    `${nombre}: estado de las remisiones`,
    await estadoRemisiones(dbP),
    await estadoRemisiones(dbE),
  );
};

console.log(`Almacén ${ALM1}, productos ${P1} y ${P2}`);
console.log('\n1. Remisiones por despachar');
const lPhp =
  (php({ funcion: 'api:getRemisiones' }) as unknown as Array<{ ref?: string }> | null) ?? [];
const lErp = await servicio.remisiones(admin, todo);
const solo = (xs: Array<{ ref?: string }>) =>
  xs
    .map((x) => String(x.ref ?? ''))
    .filter((r) => r.startsWith('RMPRU-'))
    .sort();
comparar(
  'listado',
  solo(lPhp),
  solo(lErp),
  'el ERP clásico lista también la remisión en borrador (RMPRU-9005); erp-node solo las validadas o cerradas',
);

console.log('\n2. Despachar una remisión desde dos posiciones');
let r = await despachar(9001, [
  { linea: 91, lote: null, producto: P1, ubicacion: 1, cantidad: 5 },
  { linea: 91, lote: null, producto: P1, ubicacion: 2, cantidad: 2 },
]);
comparar('respuesta', r.php, r.erp);
await revisar('dos posiciones');

console.log('\n3. Despachar un lote');
r = await despachar(9002, [{ linea: 92, lote: 900, producto: P2, ubicacion: 3, cantidad: 4 }]);
comparar('respuesta', r.php, r.erp);
await revisar('lote');

console.log('\n4. Validaciones');
r = await despachar(9004, [{ linea: 94, lote: null, producto: P1, ubicacion: 2, cantidad: 10 }]);
comparar('más de lo que hay en la posición: rechazado', r.php, r.erp);
await revisar('sin cambios');
r = await despachar(9001, [{ linea: 91, lote: null, producto: P1, ubicacion: 2, cantidad: 1 }]);
comparar('remisión ya despachada: rechazado', r.php, r.erp);
await revisar('sin cambios');
r = await despachar(9003, [{ linea: 93, lote: null, producto: P1, ubicacion: 2, cantidad: 2 }]);
const medias =
  'el ERP clásico despacha a medias y marca la remisión; erp-node exige todo lo de la remisión';
comparar('despacho a medias', r.php, r.erp, medias);
comparar('a medias: lo ubicado', await ubicado(dbP), await ubicado(dbE), medias);
comparar('a medias: movimientos', await movimientos(dbP), await movimientos(dbE), medias);
comparar('a medias: estado', await estadoRemisiones(dbP), await estadoRemisiones(dbE), medias);

console.log('\n5. Stock del almacén');
comparar(
  'stock y lote',
  await stockAlmacen(dbP),
  await stockAlmacen(dbE),
  'el ERP clásico resta el stock y el lote sin movimiento de inventario; en erp-node la bodega solo ubica (lo resta la venta)',
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
