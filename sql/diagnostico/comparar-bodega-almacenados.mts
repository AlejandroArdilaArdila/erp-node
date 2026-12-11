/**
 * Comparador de Bodega (EWM) · Productos almacenados: setMercanciaAlmacenada real de
 * custom/integrosewm/class/api_bodega.class.php (por php/bodega-copia.php) contra erp-node
 * (AlmacenadosBodegaService, con los permisos de producción más los scripts de bodega), cada lado
 * en su copia. Compara lo ubicado en cada posición y los movimientos después de cada movimiento.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-almacenados.mts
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
const { AlmacenadosBodegaService } =
  await import('../../libs/domain/src/bodega/almacenados-bodega.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_alm_php';
const E = 'mercaboy_prueba_alm_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `almacenados-${process.pid}.sql`);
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

// ── Siembra: pasillo A (racks 11 y 12) en un almacén y B (rack 30) en otro, con producto ubicado ─
const dbP0 = pool(P);
await dbP0.query('DELETE FROM llx_ewm_producto_movimiento');
await dbP0.query('DELETE FROM llx_ewm_product_ubicacion');
await dbP0.query('DELETE FROM llx_ewm_rack');
await dbP0.query('DELETE FROM llx_ewm_pasillo');
if (Number((await q(dbP0, 'SELECT COUNT(*) AS n FROM llx_entrepot'))[0]?.n) < 2) {
  await dbP0.query(
    `INSERT INTO llx_entrepot (ref, entity, statut, datec) VALUES ('Bodega prueba 2', 1, 1, NOW())`,
  );
}
const alms = await q(dbP0, 'SELECT rowid FROM llx_entrepot ORDER BY statut DESC, rowid LIMIT 2');
const [ALM1, ALM2] = alms.map((a) => Number(a.rowid));
await dbP0.query(
  `INSERT INTO llx_ewm_pasillo (rowid, almacen_id, name, type, capacity, dataposicion, rack_i, rack_d,
     usuario_creacion, fecha_creacion, usuario_edicion, fecha_edicion, color)
   VALUES (1, ?, 'A', '', 0, '{}', 1, 1, 1, NOW(), 1, NOW(), '#ff0000'),
          (2, ?, 'B', '', 0, '{}', 1, 0, 1, NOW(), 1, NOW(), '#ff0000')`,
  [ALM1, ALM2],
);
await dbP0.query(
  `INSERT INTO llx_ewm_rack (rowid, pasillo_id, niveles, estibas, capacidad, categoria, orientacion)
   VALUES (11, 1, 4, 10, 0, 1, 1), (12, 1, 3, 5, 0, 1, 2), (30, 2, 4, 4, 0, 1, 1)`,
);
const prods = await q(dbP0, 'SELECT rowid FROM llx_product ORDER BY rowid LIMIT 2');
const [P1, P2] = prods.map((p) => Number(p.rowid));
const coord = (rack: number, pasillo: number, nivel: number, estiba: number) =>
  JSON.stringify({ pasillo_id: pasillo, rack_id: rack, nivel, estiba });
await dbP0.query(
  `INSERT INTO llx_ewm_product_ubicacion (rowid, product_id, ubicacion_id, qty, fecha_asignacion, coordenada)
   VALUES (1, ?, 11, 20, NOW(), ?), (2, ?, 11, 10, NOW(), ?), (3, ?, 12, 5, NOW(), ?)`,
  [P1, coord(11, 1, 1, 1), P2, coord(11, 1, 1, 2), P1, coord(12, 1, 2, 3)],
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
const servicio = new AlmacenadosBodegaService(
  new UbicacionesRepositorio(dbErp),
  { basicosPorIds: async () => new Map() } as never,
  { lotesPorIds: async () => new Map() } as never,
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
    .salida as { status: number; msg: string };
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

const mover = async (o: {
  origen: number;
  producto: number;
  rackOrigen: number;
  rack: number;
  pasillo: number;
  nivel: number;
  estiba: number;
  cantidad: number;
}) => {
  const rPhp = php({
    funcion: 'api:setMercanciaAlmacenada',
    datos: [
      {
        ubicacion_id: o.origen,
        rowid: o.producto,
        coordenada_origen: { rack_id: o.rackOrigen },
        coordenada_destino: {
          nivel: o.nivel,
          estiba: o.estiba,
          rack_id: o.rack,
          pasillo_destino_id: o.pasillo,
          cantidad: o.cantidad,
        },
      },
    ],
  });
  const rErp = await erp(
    servicio.mover(admin, todo, {
      movimientos: [
        {
          idUbicacion: o.origen,
          idRack: o.rack,
          nivel: o.nivel,
          estiba: o.estiba,
          cantidad: o.cantidad,
        },
      ],
    }),
  );
  return {
    php: rPhp.status === 1,
    erp: !(rErp && typeof rErp === 'object' && 'error' in rErp),
    rErp,
  };
};
const revisar = async (nombre: string) => {
  comparar(`${nombre}: lo ubicado por posición`, await ubicado(dbP), await ubicado(dbE));
  comparar(`${nombre}: movimientos`, await movimientos(dbP), await movimientos(dbE));
};
const base = { origen: 1, producto: P1, rackOrigen: 11, pasillo: 1 };

console.log(`Almacenes ${ALM1} y ${ALM2}, productos ${P1} y ${P2}`);
console.log('\n1. A una posición donde ya está el producto');
let r = await mover({ ...base, rack: 12, nivel: 2, estiba: 3, cantidad: 8 });
comparar('respuesta', r.php, r.erp);
await revisar('suma');

console.log('\n2. A una posición vacía');
r = await mover({ ...base, rack: 11, nivel: 3, estiba: 4, cantidad: 4 });
comparar('respuesta', r.php, r.erp);
await revisar('nueva');

console.log('\n3. Todo lo que queda (el origen queda en cero)');
r = await mover({ ...base, rack: 12, nivel: 1, estiba: 1, cantidad: 8 });
comparar('respuesta', r.php, r.erp);
await revisar('todo');

console.log('\n4. Validaciones');
const b2 = { origen: 2, producto: P2, rackOrigen: 11, pasillo: 1 };
r = await mover({ ...b2, rack: 12, nivel: 1, estiba: 2, cantidad: 15 });
comparar('más de lo que hay: rechazado', r.php, r.erp);
await revisar('sin cambios');
r = await mover({ ...b2, rack: 30, pasillo: 2, nivel: 1, estiba: 1, cantidad: 2 });
comparar(
  'a otro almacén',
  r.php,
  r.erp,
  'el ERP clásico mueve a un pasillo de otro almacén sin trasladar el stock; erp-node pide un traslado',
);
r = await mover({ ...b2, rack: 12, nivel: 9, estiba: 1, cantidad: 1 });
comparar(
  'nivel fuera del rack',
  r.php,
  r.erp,
  'el ERP clásico guarda un nivel que el rack no tiene; erp-node lo rechaza',
);
r = await mover({ ...b2, rack: 11, nivel: 1, estiba: 2, cantidad: 1 });
comparar(
  'a la misma posición',
  r.php,
  r.erp,
  'el ERP clásico resta y suma en la misma fila y deja un movimiento; erp-node lo rechaza',
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
