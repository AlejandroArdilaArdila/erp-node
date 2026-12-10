/**
 * Comparador de "Promociones" de la tienda en línea: la tabla de la página real
 * custom/integrosecommerce/promociones.php (php/tienda-copia.php) contra erp-node
 * (PromocionesTiendaService), fila por fila, con promociones sembradas en cada situación (iguales en
 * las dos copias), y el estado "pendiente" contra el SQL de EcommerceSync::syncChangedPromotions.
 * Solo consulta: el puente rechaza las acciones que llaman a la tienda.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tienda-promociones.mts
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
const { PromocionesTiendaRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/promociones-tienda.repositorio.js');
const { PromocionesTiendaService } =
  await import('../../libs/domain/src/tienda-en-linea/promociones-tienda.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tiendap_php';
const COPIA_ERP = 'mercaboy_prueba_tiendap_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tiendap-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${copia}; CREATE DATABASE ${copia} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${copia} < ${volcado}`], {
    env: mysqlEnv,
  });
}
rmSync(volcado);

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
const dbPhp = pool(COPIA_PHP);
const dbErpAdmin = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, []);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
let limpio = false;
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        '-e',
        `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`,
      ],
      { env: mysqlEnv },
    );
  }
};
process.on('exit', limpiar);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// Nunca hacia la tienda real.
for (const db of [dbPhp, dbErpAdmin]) {
  await db.query(
    "UPDATE llx_const SET value = 'http://127.0.0.1:9/api/integracion/v1' WHERE name = 'INTEGROSECOMMERCE_URL'",
  );
}

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const servicio = new PromocionesTiendaService(new PromocionesTiendaRepositorio(dbErp));

interface RespuestaPhp {
  ids: number[];
  filas: number[];
  tabla: string[][];
  total: number | null;
  resumen: string | null;
  redireccion: string | null;
}
const php = (get: Record<string, unknown>, post: Record<string, unknown> = {}): RespuestaPhp => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tienda-copia.php',
    ],
    {
      env: {
        ...env,
        COPIA: COPIA_PHP,
        PETICION: JSON.stringify({ pagina: 'promociones.php', get, post }),
      },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as RespuestaPhp;
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 600)}\n      ERP ${jb.slice(0, 600)}`);
  }
};

// ── Siembra: copias de una promoción existente en cada situación frente a la tienda.
const [base] = await q(dbPhp, `SELECT rowid FROM llx_integros_promociones ORDER BY rowid LIMIT 1`);
if (!base) throw new Error('La copia no tiene promociones');
const columnas = (await q(dbPhp, `SHOW COLUMNS FROM llx_integros_promociones`))
  .map((c) => String(c.Field))
  .filter(
    (c) => !['rowid', 'code', 'status', 'discount_type', 'discount', 'date_end', 'tms'].includes(c),
  );
const casos = [
  // código, status, tipo, descuento, fin, fila en la tienda: [store_id, acción, error, ¿cambió después?]
  ['TT-PEND-NUEVA', 2, 1, '10', '2099-12-31 23:59:00', null],
  ['TT-PEND-CAMBIO', 2, 1, '15', '2099-12-31 23:59:00', [701, 'actualizada', null, true]],
  ['TT-ENVIADA', 2, 1, '20', '2099-12-31 23:59:00', [702, 'creada', null, false]],
  [
    'TT-ERROR',
    2,
    1,
    '5',
    '2099-12-31 23:59:00',
    [null, null, 'HTTP 422 producto inexistente', false],
  ],
  ['TT-TIPO3', 2, 3, null, '2099-12-31 23:59:00', null],
  ['TT-SUSPENDIDA', 3, 1, '12', '2099-12-31 23:59:00', null],
  ['TT-VENCIDA', 2, 1, '8', '2020-01-31 23:59:00', null],
] as const;
for (const db of [dbPhp, dbErpAdmin]) {
  for (const [i, [codigo, status, tipo, descuento, fin, tienda]] of casos.entries()) {
    const id = 990001 + i;
    await db.query(
      `INSERT INTO llx_integros_promociones (rowid, code, status, discount_type, discount, date_end, tms, ${columnas.join(', ')})
       SELECT ?, ?, ?, ?, ?, ?, '2026-11-10 10:00:00', ${columnas.join(', ')}
         FROM llx_integros_promociones WHERE rowid = ?`,
      [id, codigo, status, tipo, descuento, fin, base.rowid],
    );
    if (tienda) {
      const [store, accion, error, cambio] = tienda;
      await db.query(
        `INSERT INTO llx_integrosecommerce_promotion
           (fk_prom, store_id, last_action, date_sync, last_error, date_error, tms)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          store,
          accion,
          accion ? '2026-11-12 15:30:00' : null,
          error,
          error ? '2026-11-12 15:31:00' : null,
          cambio ? '2026-11-01 00:00:00' : '2026-11-20 00:00:00',
        ],
      );
    }
  }
}

console.log('Listado (fila por fila, en el orden de la página)');
const p = php({});
const e = await servicio.consultar({ desde: 0, cantidad: 500 });
const fecha = (t: string | null) =>
  t ? `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)}` : '';
const hora = (t: string | null) => {
  if (!t) return '';
  const h = Number(t.slice(11, 13));
  return `${fecha(t)} ${String(((h + 11) % 12) + 1).padStart(2, '0')}:${t.slice(14, 16)} ${h < 12 ? 'AM' : 'PM'}`;
};
const comoPhp = (f: (typeof e.filas)[number]) => [
  f.codigo ?? '',
  f.descripcion ?? '',
  f.estadoErp === 2 ? 'Activa' : `Inactiva (${f.estadoErp})`,
  f.tipo === 1 ? 'Porcentaje' : `Tipo ${f.tipo} (no se envía)`,
  f.descuento !== null ? `${String(Number(f.descuento))} %` : '',
  `${fecha(f.inicio)} → ${fecha(f.fin)}`,
  String(f.productos),
  f.ultimaAccion ? `${f.ultimaAccion} | ${hora(f.fechaEnvio)}` : '—',
  f.error ?? '',
];
comparar('cantidad de filas', p.tabla.length, e.total);
for (const [i, fila] of p.tabla.entries()) {
  const php9 = fila.slice(0, 9);
  const erp = e.filas[i] ? comoPhp(e.filas[i]) : null;
  comparar(`fila ${i + 1} (${php9[0]})`, php9, erp);
}

console.log('Pendientes de envío (SQL de syncChangedPromotions)');
const cron = (
  await q(
    dbPhp,
    `SELECT pr.rowid FROM llx_integros_promociones pr
       LEFT JOIN llx_integrosecommerce_promotion s ON s.fk_prom = pr.rowid
      WHERE (s.rowid IS NULL AND pr.status = 2 AND pr.discount_type = 1 AND (pr.date_end IS NULL OR DATE(pr.date_end) >= CURDATE()))
         OR (s.store_id IS NOT NULL AND pr.tms > s.tms)
      ORDER BY pr.rowid`,
  )
).map((f) => Number(f.rowid));
const pend = (
  await servicio.consultar({
    desde: 0,
    cantidad: 500,
    orden: { campo: 'id', descendente: false },
    filtros: [{ campo: 'estado', operador: 'igual', valores: ['pendiente'] }],
  })
).filas.map((f) => f.id);
comparar('pendientes = las que enviará la tarea', cron, pend);
const r = await servicio.resumen();
comparar('resumen: pendientes', cron.length, r.pendientes);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias === 0 ? 0 : 1);
