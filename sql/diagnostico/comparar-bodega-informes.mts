/**
 * Comparador de Bodega (EWM) · Informes: listExistencias y listMovimientos reales de
 * custom/integrosewm/class/api_bodega.class.php (por php/bodega-copia.php) contra erp-node
 * (InformesBodegaService, con los permisos de producción). Solo leen: una sola copia para los dos.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-informes.mts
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
const { ConteoBodegaService } =
  await import('../../libs/domain/src/bodega/conteo-bodega.service.js');
const { InformesBodegaService } =
  await import('../../libs/domain/src/bodega/informes-bodega.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const P = 'mercaboy_prueba_inf_bod';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `informes-bodega-${process.pid}.sql`);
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
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}`], { env: mysqlEnv });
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

// ── Siembra: pasillos A y B con producto (uno con lote) y un movimiento de cada tipo ──────────
const db0 = pool(P);
await db0.query('DELETE FROM llx_ewm_producto_movimiento');
await db0.query('DELETE FROM llx_ewm_product_ubicacion');
await db0.query('DELETE FROM llx_ewm_rack');
await db0.query('DELETE FROM llx_ewm_pasillo');
const ALM1 = Number(
  (await q(db0, 'SELECT rowid FROM llx_entrepot ORDER BY statut DESC, rowid LIMIT 1'))[0]?.rowid,
);
await db0.query(
  `INSERT INTO llx_ewm_pasillo (rowid, almacen_id, name, type, capacity, dataposicion, rack_i, rack_d,
     usuario_creacion, fecha_creacion, usuario_edicion, fecha_edicion, color)
   VALUES (1, ?, 'A', '', 0, '{}', 1, 1, 1, NOW(), 1, NOW(), '#ff0000'),
          (2, ?, 'B', '', 0, '{}', 1, 0, 1, NOW(), 1, NOW(), '#ff0000')`,
  [ALM1, ALM1],
);
await db0.query(
  `INSERT INTO llx_ewm_rack (rowid, pasillo_id, niveles, estibas, capacidad, categoria, orientacion)
   VALUES (11, 1, 4, 10, 0, 1, 1), (12, 1, 3, 5, 0, 1, 2), (30, 2, 4, 4, 0, 1, 1)`,
);
const prods = await q(
  db0,
  'SELECT rowid FROM llx_product WHERE fk_product_type = 0 ORDER BY rowid LIMIT 2',
);
const [P1, P2] = prods.map((p) => Number(p.rowid));
await db0.query(
  `INSERT INTO llx_product_stock (fk_product, fk_entrepot, reel) VALUES (?, ?, 100)
   ON DUPLICATE KEY UPDATE reel = reel`,
  [P2, ALM1],
);
const ps2 = Number(
  (
    await q(db0, 'SELECT rowid FROM llx_product_stock WHERE fk_product = ? AND fk_entrepot = ?', [
      P2,
      ALM1,
    ])
  )[0]?.rowid,
);
await db0.query(
  `INSERT INTO llx_product_batch (rowid, fk_product_stock, batch, qty) VALUES (900, ?, 'L-PRU', 50)`,
  [ps2],
);
const coord = (rack: number, pasillo: number, nivel: number, estiba: number) =>
  JSON.stringify({ pasillo_id: pasillo, rack_id: rack, nivel, estiba });
await db0.query(
  `INSERT INTO llx_ewm_product_ubicacion (rowid, product_id, ubicacion_id, qty, fecha_asignacion, coordenada, fk_product_batch)
   VALUES (1, ?, 11, 20, NOW(), ?, NULL), (2, ?, 12, 7, NOW(), ?, 900),
          (3, ?, 30, 4, NOW(), ?, NULL), (4, ?, 11, 0, NOW(), ?, NULL)`,
  [P1, coord(11, 1, 1, 1), P2, coord(12, 1, 2, 3), P1, coord(30, 2, 3, 2), P1, coord(11, 1, 4, 4)],
);
await db0.query(
  `INSERT INTO llx_ewm_producto_movimiento
     (rowid, producto_ubicacion_id, tipo_movimiento, qty, ubicacion_origen_id, ubicacion_destino_id, fecha_movimiento, fk_user)
   VALUES (1, 1, 0, 24, NULL, 11, '2026-12-03 09:15:00', 1),
          (2, 3, 1, 4, 11, 30, '2026-12-05 11:00:00', 1),
          (3, 2, 2, 3, 12, NULL, '2026-12-07 16:45:00', 1),
          (4, 1, 0, 9, NULL, 11, '2026-11-20 08:00:00', 1)`,
);
await db0.end();

const db = pool(P);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, P, ['sql/2026-12-10_bodega-recepciones.sql']);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(P, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const nombres = new Map(
  (await q(db, 'SELECT rowid, ref, label FROM llx_product WHERE rowid IN (?, ?)', [P1, P2])).map(
    (f) => [Number(f.rowid), { ref: String(f.ref), etiqueta: String(f.label) }],
  ),
);
const usuarios = new Map(
  (await q(db, 'SELECT rowid, login, firstname, lastname FROM llx_user WHERE rowid = 1')).map(
    (f) => [
      Number(f.rowid),
      {
        id: 1,
        login: String(f.login),
        nombre: f.firstname as string | null,
        apellido: f.lastname as string | null,
      },
    ],
  ),
);
const servicio = new InformesBodegaService(
  new UbicacionesRepositorio(dbErp),
  { basicosPorIds: async () => nombres } as never,
  { lotesPorIds: async () => new Map([[900, 'L-PRU']]) } as never,
  new AlmacenesService(new AlmacenesRepositorio(dbErp)),
  { nombresPorIds: async () => usuarios } as never,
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
    .salida as unknown;
};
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

const lado = (o: unknown) => (Number(o) === 2 ? 'derecho' : Number(o) === 1 ? 'izquierdo' : '');

console.log(`Almacén ${ALM1}, productos ${P1} y ${P2}`);
console.log('\n1. Informe de existencias');
const ePhp = JSON.parse(
  String(php({ funcion: 'api:listExistencias', get: { sortBy: 'bi.rowid', sort: 'ASC' } })),
) as {
  rowData: Array<Record<string, string>>;
};
const eErp = await servicio.existencias(admin, todo);
const fila = (r: (string | number)[]) => r.map(String).join(' | ');
comparar(
  'filas (con cantidad)',
  ePhp.rowData
    .map((f) => {
      const c = JSON.parse(f['bi.coordenada'] ?? '{}') as { nivel: number; estiba: number };
      return fila([
        f['bi.rowid']!,
        f['p.ref']!,
        f['lote'] ?? '',
        f['bi.qty']!,
        f['e.ref']!,
        f['pa.name']!,
        lado(f['r.orientacion']),
        c.nivel,
        c.estiba,
      ]);
    })
    .sort(),
  eErp.filas
    .map((f) =>
      fila([f.id, f.ref, f.lote, f.cantidad, f.almacen, f.pasillo, f.lado, f.nivel, f.estiba]),
    )
    .sort(),
);

console.log('\n2. Movimientos de bodega');
const mPhp = php({ funcion: 'api:listMovimientos', get: { limit: 'LIMIT 50 OFFSET 0' } }) as {
  rows: Array<Record<string, string | null>>;
};
const mErp = await servicio.movimientos(admin, todo, '2026-11-01', '2026-12-31');
/** Origen y destino como los arma listadoMovimientos.js, con el formato de erp-node. */
const ubic = (f: Record<string, string | null>, cual: 'Origen' | 'Destino') => {
  const tipo = f['m.tipo_movimiento'];
  if (cual === 'Origen' && tipo === '0') return 'Proveedor';
  if (cual === 'Destino' && tipo === '2') return 'Cliente';
  const c = JSON.parse(f['pu.coordenada'] ?? '{}') as { nivel?: number; estiba?: number };
  const base = [
    f[`almacen${cual}`],
    `Pasillo ${f[`pasillo${cual}`]}`,
    lado(f[`orientacion${cual}`]),
  ]
    .filter(Boolean)
    .join(' › ');
  return c.nivel ? `${base} › N${c.nivel} E${c.estiba}` : base;
};
const movPhp = (tipo: string) =>
  mPhp.rows
    .filter((f) => f['m.tipo_movimiento'] === tipo)
    .map((f) =>
      fila([
        f['m.fecha_movimiento']!,
        f['p.ref']!,
        Number(f['m.qty']),
        ubic(f, 'Origen'),
        ubic(f, 'Destino'),
        String(f.creadoPor).trim(),
      ]),
    )
    .sort();
const movErp = (tipo: string) =>
  mErp.filas
    .filter((f) => f.tipo === tipo)
    .map((f) => fila([f.fecha, f.ref, f.cantidad, f.origen, f.destino, f.usuario]))
    .sort();
comparar('recepciones', movPhp('0'), movErp('Recepción'));
comparar('salidas', movPhp('2'), movErp('Salida'));
comparar(
  'movimientos entre posiciones',
  movPhp('1'),
  movErp('Movimiento'),
  'el ERP clásico pone en el origen el nivel y la estiba del destino; erp-node muestra solo el rack de origen',
);
comparar('cantidad en el rango', mPhp.rows.length, mErp.filas.length);
const dic = await servicio.movimientos(admin, todo, '2026-12-01', '2026-12-31');
comparar('filtro por fechas (diciembre)', 3, dic.filas.length);

console.log('\n3. Ajuste por conteo (erp-node) y lo que lee el ERP clásico después');
const conteo = new ConteoBodegaService(
  new UbicacionesRepositorio(dbErp),
  { basicosPorIds: async () => nombres } as never,
  { lotesPorIds: async () => new Map() } as never,
  new TransaccionesLegado(dbErp, dbServicios as never),
  new Reloj(),
);
await conteo.ajustar(admin, todo, {
  ajustes: [
    { idUbicacion: 1, sistema: 20, contado: 18 },
    { idUbicacion: 3, sistema: 4, contado: 6 },
  ],
});
const e2Php = JSON.parse(
  String(php({ funcion: 'api:listExistencias', get: { sortBy: 'bi.rowid', sort: 'ASC' } })),
) as { rowData: Array<Record<string, string>> };
const e2Erp = await servicio.existencias(admin, todo);
comparar(
  'existencias después del conteo',
  e2Php.rowData.map((f) => `${f['bi.rowid']}:${f['bi.qty']}`).sort(),
  e2Erp.filas.map((f) => `${f.id}:${f.cantidad}`).sort(),
);
const m2Php = php({ funcion: 'api:listMovimientos', get: { limit: 'LIMIT 50 OFFSET 0' } }) as {
  rows: Array<Record<string, string | null>>;
};
comparar(
  'el ERP clásico lista los ajustes (tipo 3) sin fallar',
  m2Php.rows
    .filter((f) => f['m.tipo_movimiento'] === '3')
    .map((f) => Number(f['m.qty']))
    .sort(),
  [2, 2],
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await db.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
