/**
 * Comparador de Bodega (EWM) · Remisiones de salida y de entrada: getRemisiones,
 * getRemisionesFourn y getRemisionDetalles reales de custom/integrosewm/class/api_remision*.class.php
 * (por php/bodega-copia.php) contra erp-node (RemisionesBodegaService con el repositorio real y los
 * permisos de producción), sobre la misma copia: solo lee.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-remisiones.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { RemisionesRepositorio } =
  await import('../../libs/domain/src/bodega/remisiones.repositorio.js');
const { RemisionesBodegaService } =
  await import('../../libs/domain/src/bodega/remisiones-bodega.service.js');

const env = process.env;
const P = 'mercaboy_prueba_rem_php';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `remisiones-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    '-e',
    `DROP DATABASE IF EXISTS ${P}; CREATE DATABASE ${P} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  ],
  { env: mysqlEnv },
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${P} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);

let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarLimitado();
  if (!env.CONSERVAR_COPIAS) {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}`], { env: mysqlEnv });
  }
};
process.on('exit', limpiar);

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

// ── Siembra: remisiones de salida y de entrada en todos los estados ──
const db = pool(P);
const uno = async (s: string) => Number((await q(db, s))[0]?.rowid ?? 0);
const SOC = await uno('SELECT rowid FROM llx_societe ORDER BY rowid LIMIT 1');
const SOC2 = await uno('SELECT rowid FROM llx_societe ORDER BY rowid DESC LIMIT 1');
const FAC = await uno('SELECT rowid FROM llx_facture WHERE entity = 1 ORDER BY rowid DESC LIMIT 1');
const FACF = await uno(
  'SELECT rowid FROM llx_facture_fourn WHERE entity = 1 ORDER BY rowid DESC LIMIT 1',
);
const prods = await q(
  db,
  'SELECT rowid FROM llx_product WHERE fk_product_type = 0 ORDER BY rowid LIMIT 2',
);
const [P1, P2] = prods.map((p) => Number(p.rowid));
const LOTE = await uno('SELECT rowid FROM llx_product_batch ORDER BY rowid LIMIT 1');

for (const t of [
  'integros_remisiondet',
  'integros_remision',
  'integros_remision_fourn_det',
  'integros_remision_fourn',
]) {
  await db.query(`DELETE FROM llx_${t}`);
}
const cab = `(rowid, ref, entity, fk_soc, datef, date_lim_reglement, datec, date_valid, fk_statut,
  total_ht, total_tva, localtax1, total_ttc, fk_user_author, fk_user_valid, note_public, note_private`;
await db.query(
  `INSERT INTO llx_integros_remision ${cab}, ref_client, fk_facture, estado) VALUES
   (9101, 'RMPRU-9101', 1, ?, '2026-12-03', '2026-12-18', '2026-12-03 08:15:00', '2026-12-03', 1, 3001.5, 570.29, 0, 3571.79, 1, 1, 'Entregar en portería', '', 'OC-77', NULL, 0),
   (9102, 'RMPRU-9102', 1, ?, '2026-12-05', NULL, '2026-12-05 10:00:00', '2026-12-05', 2, 100000, 19000, 800, 119800, 1, 1, '', 'interna', '', ?, 1),
   (9103, 'RMPRU-9103', 1, ?, '2026-12-06', NULL, '2026-12-06 11:00:00', NULL, 3, 50, 0, 0, 50, 1, NULL, '', '', '', NULL, 0),
   (9104, 'RMPRU-9104', 1, ?, '2026-12-08', NULL, '2026-12-08 12:00:00', NULL, 0, 0, 0, 0, 0, 1, NULL, '', '', '', NULL, 0),
   (9105, 'RMPRU-9105', 2, ?, '2026-12-08', NULL, '2026-12-08 12:00:00', NULL, 1, 10, 0, 0, 10, 1, NULL, '', '', '', NULL, 0),
   (9106, 'RMPRU-9106', 1, ?, '2026-11-28', NULL, '2026-11-28 12:00:00', NULL, 1, 10, 0, 0, 10, 1, NULL, '', '', '', NULL, 0)`,
  [SOC, SOC2, FAC || null, SOC, SOC, SOC, SOC],
);
await db.query(
  `INSERT INTO llx_integros_remisiondet (rowid, fk_remision, fk_product, label, description, qty, subprice,
     remise_percent, tva_tx, total_ht, total_tva, total_ttc, product_type, rang, detalle_lotes) VALUES
   (91, 9101, ?, 'Arroz', '', 3, 1000.5, 0, 19, 3001.5, 570.29, 3571.79, 0, 1, NULL),
   (92, 9102, ?, '', 'Caja x 12', 2.5, 40000, 10, 19, 100000, 19000, 119000, 0, 1, ?),
   (93, 9102, NULL, 'Transporte', '', 1, 800, 0, 0, 800, 0, 800, 1, 2, NULL)`,
  [P1, P2, LOTE ? JSON.stringify([{ loteId: LOTE, cantidad: 2.5 }]) : null],
);
await db.query(
  `INSERT INTO llx_integros_remision_fourn ${cab}, ref_supplier, fk_facture_fourn) VALUES
   (9201, 'RMEPRU-9201', 1, ?, '2026-12-04', NULL, '2026-12-04 09:00:00', '2026-12-04', 2, 2000, 380, 0, 2380, 1, 1, '', '', 'REM-PROV-1', ?),
   (9202, 'RMEPRU-9202', 1, ?, '2026-12-09', NULL, '2026-12-09 09:00:00', NULL, 0, 0, 0, 0, 0, 1, NULL, '', '', '', NULL)`,
  [SOC2, FACF || null, SOC],
);
await db.query(
  `INSERT INTO llx_integros_remision_fourn_det (rowid, fk_remision_fourn, fk_product, label, description, qty,
     subprice, remise_percent, tva_tx, total_ht, total_tva, total_ttc, product_type, rang, detalle_lotes) VALUES
   (95, 9201, ?, '', '', 4, 500, 0, 19, 2000, 380, 2380, 0, 1, NULL)`,
  [P1],
);

const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, P, []);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(P, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
// Los nombres los dan servicios de otros dominios ya publicados: aquí, consultas directas.
const mapa = async (s: string, ids: number[]) =>
  ids.length ? new Map((await q(db, s, [ids])).map((f) => [Number(f.id), f])) : new Map();
const servicio = new RemisionesBodegaService(
  new RemisionesRepositorio(dbErp),
  {
    nombresPorIds: async (ids: number[]) =>
      new Map(
        [...(await mapa('SELECT rowid AS id, nom FROM llx_societe WHERE rowid IN (?)', ids))].map(
          ([k, v]) => [k, String(v.nom)],
        ),
      ),
  } as never,
  { nombresPorIds: async () => new Map() } as never,
  {
    basicosPorIds: async (ids: number[]) =>
      new Map(
        [
          ...(await mapa(
            'SELECT rowid AS id, ref, label FROM llx_product WHERE rowid IN (?)',
            ids,
          )),
        ].map(([k, v]) => [k, { ref: String(v.ref), etiqueta: String(v.label) }]),
      ),
  } as never,
  { lotesPorIds: async () => new Map() } as never,
  {
    refsPorIds: async (ids: number[]) =>
      new Map(
        [...(await mapa('SELECT rowid AS id, ref FROM llx_facture WHERE rowid IN (?)', ids))].map(
          ([k, v]) => [k, String(v.ref)],
        ),
      ),
  } as never,
  {
    refsPorIds: async (ids: number[]) =>
      new Map(
        [
          ...(await mapa('SELECT rowid AS id, ref FROM llx_facture_fourn WHERE rowid IN (?)', ids)),
        ].map(([k, v]) => [k, { ref: String(v.ref), refProveedor: '', proveedor: '' }]),
      ),
  } as never,
  { ahora: () => new Date(2026, 11, 10, 12, 0, 0) },
);
const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

const php = (o: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/bodega-copia.php',
    ],
    { env: { ...env, COPIA: P, PETICION: JSON.stringify(o) }, maxBuffer: 64 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()} ${r.stdout.toString()}`);
  return (JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as { salida: unknown })
    .salida;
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
const num = (v: unknown) => Number(v ?? 0);
type FilaPhp = Record<string, unknown>;
const listadoPhp = (funcion: string, exportar: boolean) => {
  const r = php({
    funcion,
    ...(exportar ? { datos: true } : {}),
    get: {
      fechaRemisionInicio: '2026-12-01',
      fechaRemisionFin: '2026-12-10',
      where: '',
      limit: '',
      statusConsultado: '',
    },
  }) as { rowData?: FilaPhp[] } | null;
  return (r?.rowData ?? []).sort((a, b) => num(a['r.rowid']) - num(b['r.rowid']));
};

for (const [tipo, funcion, refTercero] of [
  ['salida', 'remision:getRemisiones', 'r.ref_client'],
  ['entrada', 'remisionFourn:getRemisionesFourn', 'r.ref_supplier'],
] as const) {
  console.log(`\n== Remisiones de ${tipo}`);
  const lPhp = listadoPhp(funcion, true);
  const lErp = (await servicio.listado(admin, todo, tipo, '2026-12-01', '2026-12-10')).remisiones
    .slice()
    .sort((a, b) => a.id - b.id);
  const ids = (xs: number[]) => xs.join(',');
  const otraEntidad = lPhp.some((f) => num(f['r.rowid']) === 9105);
  comparar(
    'remisiones del rango',
    ids(lPhp.map((f) => num(f['r.rowid']))),
    ids(lErp.map((f) => f.id)),
    otraEntidad ? 'el ERP clásico lista también la remisión de otra entidad (9105)' : undefined,
  );
  const comunes = lPhp.filter((f) => lErp.some((e) => e.id === num(f['r.rowid'])));
  const datos = (f: {
    id: number;
    ref: string;
    refTercero: string;
    tercero: string;
    fecha: string;
    fkStatut: number;
    totalSinIva: string;
    iva: string;
    total: string;
    impoconsumo: string;
  }) => [
    f.id,
    f.ref,
    f.refTercero,
    f.tercero,
    f.fecha,
    f.fkStatut,
    num(f.totalSinIva),
    num(f.iva),
    num(f.impoconsumo),
    num(f.total),
  ];
  comparar(
    'ref, ref. del tercero, tercero, fecha, estado y totales (exportación)',
    comunes.map((f) =>
      datos({
        id: num(f['r.rowid']),
        ref: String(f['r.ref']),
        refTercero: String(f[refTercero] ?? ''),
        tercero: String(f['s.nom'] ?? ''),
        fecha: String(f['r.datef'] ?? ''),
        fkStatut: num(f['_fk_statut_numerico_pdf']),
        totalSinIva: String(f['r.total_ht']),
        iva: String(f['r.total_tva']),
        impoconsumo: String(f['r.localtax1'] ?? 0),
        total: String(f['r.total_ttc']),
      }),
    ),
    lErp.map(datos),
  );
  const pantalla = listadoPhp(funcion, false).filter((f) =>
    lErp.some((e) => e.id === num(f['r.rowid'])),
  );
  comparar(
    'fechas en pantalla',
    pantalla.map((f) => f['r.datef']),
    lErp.map((f) => f.fecha),
    'el ERP clásico suma un día a todas las fechas del listado en pantalla',
  );
  const anulada = lPhp.find((f) => num(f['_fk_statut_numerico_pdf']) === 3);
  if (anulada) {
    comparar(
      'texto del estado anulada',
      anulada['r.fk_statut'],
      lErp.find((f) => f.fkStatut === 3)?.estado,
      'el ERP clásico la muestra como «Estado no seteado»',
    );
  }

  for (const id of lErp.map((f) => f.id)) {
    const dPhp = (php({ funcion: funcion.replace(/:.*/, ':getRemisionDetalles'), datos: id }) ??
      []) as FilaPhp[];
    const ficha = await servicio.ficha(admin, todo, tipo, id);
    comparar(
      `líneas de ${ficha.ref}`,
      dPhp.map((l) => [
        l.label ?? '',
        num(l.qty),
        num(l.price),
        num(l.remise_percent),
        num(l.tva_tx),
        num(l.total_ttc),
        l.descripcion ?? null,
      ]),
      ficha.lineas.map((l) => [
        l.idProducto === null
          ? l.producto
          : (dPhp.find((x) => x.descripcion === `${l.ref}-${l.producto}`)?.label ?? ''),
        num(l.cantidad),
        num(l.precio),
        num(l.descuento),
        num(l.iva),
        num(l.total),
        l.idProducto === null ? null : `${l.ref}-${l.producto}`,
      ]),
    );
  }
}

console.log('\n== Otra entidad y rango');
const otra = await servicio.ficha(admin, todo, 'salida', 9105).then(
  () => 'se ve',
  (e: { status?: number }) => e.status,
);
comparar('ficha de otra entidad: no existe', 404, otra);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await db.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
