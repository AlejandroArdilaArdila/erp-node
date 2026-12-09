/**
 * Comparador de la aprobación de horas extra (T8a): custom/nomina (php/nomina-horas-extra-copia.php:
 * AprobacionhorasApi) contra erp-node (HorasExtraService), cada uno en su COPIA y erp-node con los
 * permisos de producción.
 *
 * Inserta en las dos copias las mismas solicitudes (como integrostime) y compara los listados,
 * aprobar, rechazar, los rechazos y la fila guardada. Diferencias ESPERADAS: las de
 * docs/pendientes-equipo.md (horas extra) que aparezcan.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-horas-extra.mts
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
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { ParametrosNominaService } =
  await import('../../libs/domain/src/nomina/comun/parametros-nomina.service.js');
const { HorasExtraRepositorio } =
  await import('../../libs/domain/src/nomina/horas-extra/horas-extra.repositorio.js');
const { HorasExtraService } =
  await import('../../libs/domain/src/nomina/horas-extra/horas-extra.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_horas_php';
const COPIA_ERP = 'mercaboy_prueba_horas_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `horas-${process.pid}.sql`);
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
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-08_nomina-escrituras.sql',
]);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
// Si algo falla a medias, las copias y el usuario de prueba se borran igual al salir.
let limpio = false;
process.on('exit', () => {
  if (limpio) return;
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        '-e',
        `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`,
      ],
      {
        env: mysqlEnv,
      },
    );
  }
});
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const parametros = new ParametrosNominaService(constantes, new BaseNominaRepositorio(dbErp));
const servicio = new HorasExtraService(
  new HorasExtraRepositorio(dbErp),
  transacciones,
  new Reloj(),
  parametros,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, cuerpo: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-horas-extra-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, cuerpo }) },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null');
};
/** El error de erp-node (HttpException) como respuesta, para compararlo. */
const erp = async (f: () => Promise<unknown>): Promise<unknown> => {
  try {
    return await f();
  } catch (e) {
    const r = (e as { getResponse?: () => unknown }).getResponse?.();
    if (r)
      return { excepcionErp: (e as { getStatus: () => number }).getStatus(), ...(r as object) };
    throw e;
  }
};
/** Números (o textos numéricos) a número con 2 decimales; null/'' iguales; claves ordenadas. */
const NUMERO = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/i;
function normalizar(v: unknown): unknown {
  if (typeof v === 'number') return Math.round(v * 100) / 100;
  if (typeof v === 'string' && NUMERO.test(v.trim())) return Math.round(Number(v) * 100) / 100;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (Array.isArray(v)) return v.map(normalizar);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, normalizar((v as Record<string, unknown>)[k])]),
    );
  }
  return v === '' ? null : v;
}

let diferencias = 0;
let esperadas = 0;
let comparaciones = 0;
/** Recorre los dos valores y reporta las rutas que difieren (hasta 12 por comparación). */
let redondeos = 0;
function comparar(que: string, a: unknown, b: unknown, ignorar: string[] = [], tolerancia = 0) {
  comparaciones++;
  const difs: string[] = [];
  const recorrer = (x: unknown, y: unknown, ruta: string) => {
    if (difs.length >= 12) return;
    if (ignorar.some((i) => ruta === i || ruta.startsWith(`${i}.`) || ruta.startsWith(`${i}[`))) {
      return;
    }
    if (x && y && typeof x === 'object' && typeof y === 'object') {
      if (Array.isArray(x) !== Array.isArray(y)) {
        difs.push(
          `${ruta}: php ${JSON.stringify(x).slice(0, 200)} | erp ${JSON.stringify(y).slice(0, 200)}`,
        );
        return;
      }
      const claves = new Set([...Object.keys(x), ...Object.keys(y)]);
      for (const k of claves) {
        recorrer(
          (x as Record<string, unknown>)[k],
          (y as Record<string, unknown>)[k],
          Array.isArray(x) ? `${ruta}[${k}]` : ruta ? `${ruta}.${k}` : k,
        );
      }
      return;
    }
    if (
      tolerancia > 0 &&
      typeof x === 'number' &&
      typeof y === 'number' &&
      x !== y &&
      Math.abs(x - y) <= tolerancia
    ) {
      redondeos++;
      return;
    }
    if (JSON.stringify(x) !== JSON.stringify(y)) {
      difs.push(
        `${ruta}: php ${JSON.stringify(x)?.slice(0, 300)} | erp ${JSON.stringify(y)?.slice(0, 300)}`,
      );
    }
  };
  recorrer(normalizar(a), normalizar(b), '');
  if (difs.length) {
    diferencias++;
    console.log(`  DIFERENCIA ${que}`);
    for (const d of difs) console.log(`    ${d}`);
  }
}
const esperada = (que: string) => {
  esperadas++;
  console.log(`  ESPERADA ${que}`);
};

// ── Preparación: solicitudes como las crea integrostime, iguales en las dos copias ────────────
const SOLICITUDES: Array<[number, string, string, string, string, number]> = [
  // fk_user, fecha, desde, hasta, actividad, status
  [78, '2026-11-03', '18:00:00', '20:30:00', 'Inventario', 1],
  [79, '2026-11-10', '22:00:00', '02:00:00', 'Cierre de mes (cruza la medianoche)', 1],
  [78, '2026-11-20', '06:00:00', '08:00:00', 'Descargue', 1],
  [79, '2026-12-01', '19:00:00', '21:15:00', 'Vitrinas', 1],
  [80, '2026-12-02', '14:00:00', '16:00:00', 'Dada de baja', 0],
  [82, '2026-12-03', '17:00:00', '19:00:00', 'Para rechazar', 1],
  [80, '2026-12-04', '07:00:00', '09:30:00', 'Más de lo pedido', 1],
  [82, '2026-12-05', '07:00:00', '09:00:00', 'Con tres decimales', 1],
];
for (const db of [dbPhp, dbErpPool]) {
  for (const [u, f, d, h, a, s] of SOLICITUDES) {
    await q(
      db,
      `INSERT INTO llx_integrostime_horas_extra
         (fk_user, fecha, hora_desde, hora_hasta, actividad, estado, status, date_creation, fk_user_creat)
       VALUES (?, ?, ?, ?, ?, 'pendiente', ?, '2026-12-05 10:00:00', ?)`,
      [u, f, d, h, a, s, u],
    );
  }
}
const ids = (await q(dbPhp, 'SELECT rowid FROM llx_integrostime_horas_extra ORDER BY rowid')).map(
  (f) => Number(f.rowid),
);
const [normal, medianoche, , diciembre, deBaja, rechazo, exceso, decimales] = ids as [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
const idErp = (
  await q(dbErpPool, 'SELECT rowid FROM llx_integrostime_horas_extra ORDER BY rowid')
).map((f) => Number(f.rowid));
if (JSON.stringify(ids) !== JSON.stringify(idErp))
  throw new Error('Los ids de las copias difieren');

/** Las horas solicitadas de la franja que cruza la medianoche: el PHP las da negativas. */
function listado(que: string, a: unknown, b: unknown) {
  const p = a as Array<Record<string, unknown>>;
  const e = b as Array<Record<string, unknown>>;
  let negativas = 0;
  const pc = p.map((f) => {
    if (typeof f.horas_solicitadas === 'number' && f.horas_solicitadas < 0) {
      negativas++;
      return { ...f, horas_solicitadas: f.horas_solicitadas + 24 };
    }
    return f;
  });
  // fecha_aprobacion: el PHP con NOW() del servidor MySQL (UTC); se revisa aparte tras aprobar
  const conFecha = (l: Array<Record<string, unknown>>) =>
    l.map((f) => ({ ...f, fecha_aprobacion: f.fecha_aprobacion !== null }));
  comparar(que, conFecha(pc), conFecha(e));
  if (negativas) {
    esperada(`${que}: ${negativas} franja(s) que cruzan la medianoche, el PHP las da negativas`);
  }
}
/** La fila guardada, sin el reloj (tms, fecha_aprobacion se revisa aparte). */
const filas = async (db: Pool, sin: number[] = []) =>
  (
    await q(
      db,
      `SELECT rowid, fk_user, fecha, hora_desde, hora_hasta, actividad, estado, status,
              horas_aprobadas, fk_user_aprobador, comentario_aprobacion,
              fecha_aprobacion IS NOT NULL AS con_fecha
       FROM llx_integrostime_horas_extra ORDER BY rowid`,
    )
  ).filter((f) => !sin.includes(Number(f.rowid)));
async function tabla(que: string, sin: number[] = []) {
  comparar(
    `${que}: llx_integrostime_horas_extra`,
    await filas(dbPhp, sin),
    await filas(dbErpPool, sin),
  );
}
/** El error del PHP (RestException) contra el de erp-node. */
function error(que: string, a: unknown, b: unknown, esperadaSi?: string) {
  const p = a as { excepcion?: number; msg?: string };
  const e = b as { excepcionErp?: number; error?: string };
  if (p?.excepcion === e?.excepcionErp && p?.msg === e?.error) {
    comparar(que, p.msg, e.error);
    return;
  }
  if (esperadaSi) {
    const delPhp =
      p?.excepcion === undefined ? 'el PHP respondió ok' : `php ${p.excepcion} "${p.msg}"`;
    esperada(`${que}: ${esperadaSi} (${delPhp}; erp ${e?.excepcionErp} "${e?.error}")`);
    return;
  }
  comparar(que, a, b);
}

console.log('Listados');
listado('pendientes', php('listPendientes'), await servicio.pendientes());
listado(
  'pendientes de noviembre',
  php('listPendientes', { inicio: '2026-11-01', fin: '2026-11-30' }),
  await servicio.pendientes('2026-11-01', '2026-11-30'),
);
listado('historial vacío', php('listHistorial'), await servicio.historial());

console.log('Aprobar y rechazar');
comparar(
  'aprobar 2 de 2.5 horas',
  php('aprobar', { id: normal, horas_aprobadas: 2, comentario: 'Solo dos' }),
  await servicio.aprobar(usuario as never, normal, {
    horas_aprobadas: '2',
    comentario: 'Solo dos',
  }),
);
comparar(
  'aprobar 3.5 de 4 horas (cruza la medianoche)',
  php('aprobar', { id: medianoche, horas_aprobadas: 3.5 }),
  await servicio.aprobar(usuario as never, medianoche, { horas_aprobadas: 3.5 }),
);
comparar(
  'aprobar todas las horas (2.25)',
  php('aprobar', { id: diciembre, horas_aprobadas: '2.25', comentario: '' }),
  await servicio.aprobar(usuario as never, diciembre, { horas_aprobadas: '2.25', comentario: '' }),
);
comparar(
  'rechazar',
  php('rechazar', { id: rechazo, comentario: 'No autorizadas' }),
  await servicio.rechazar(usuario as never, rechazo, { comentario: 'No autorizadas' }),
);
await tabla('tras aprobar y rechazar');
for (const db of [dbPhp, dbErpPool]) {
  const [f] = await q(
    db,
    `SELECT COUNT(*) AS n FROM llx_integrostime_horas_extra
     WHERE fecha_aprobacion IS NOT NULL AND ABS(TIMESTAMPDIFF(MINUTE, fecha_aprobacion, ?)) > 5`,
    [new Date().toLocaleString('sv-SE').slice(0, 19)],
  );
  if (Number(f?.n) > 0) {
    if (db === dbPhp)
      esperada('fecha_aprobacion del PHP con NOW() del servidor MySQL, no la hora local');
    else comparar('fecha_aprobacion de erp-node en hora local', Number(f?.n), 0);
  }
}

console.log('Rechazos');
error(
  'aprobar una ya decidida',
  php('aprobar', { id: normal, horas_aprobadas: 1 }),
  await erp(() => servicio.aprobar(usuario as never, normal, { horas_aprobadas: 1 })),
);
error(
  'rechazar una ya decidida',
  php('rechazar', { id: rechazo }),
  await erp(() => servicio.rechazar(usuario as never, rechazo, {})),
);
error(
  'aprobar una que no existe',
  php('aprobar', { id: 99999, horas_aprobadas: 1 }),
  await erp(() => servicio.aprobar(usuario as never, 99999, { horas_aprobadas: 1 })),
  'no existe: 404, el PHP decía "ya había sido decidida" (409)',
);
error(
  'aprobar una dada de baja',
  php('aprobar', { id: deBaja, horas_aprobadas: 1 }),
  await erp(() => servicio.aprobar(usuario as never, deBaja, { horas_aprobadas: 1 })),
  'dada de baja (status 0): 404; el PHP la aprobaba',
);
error(
  'aprobar sin horas',
  php('aprobar', { id: exceso }),
  await erp(() => servicio.aprobar(usuario as never, exceso, {})),
  'mismo 400 con texto más claro',
);
error(
  'aprobar más horas de las solicitadas',
  php('aprobar', { id: exceso, horas_aprobadas: 5 }),
  await erp(() => servicio.aprobar(usuario as never, exceso, { horas_aprobadas: 5 })),
  'más de lo solicitado: 400; el PHP aprobaba 5 de 2.5',
);
error(
  'aprobar con 3 decimales',
  php('aprobar', { id: decimales, horas_aprobadas: 1.234 }),
  await erp(() => servicio.aprobar(usuario as never, decimales, { horas_aprobadas: 1.234 })),
  'más de 2 decimales: 400; el PHP aprobaba y la columna redondeaba',
);
await tabla('tras los rechazos', [exceso, deBaja, decimales]);
comparar(
  'erp-node dejó pendientes las rechazadas por entrada',
  (await filas(dbErpPool))
    .filter((f) => [exceso, deBaja, decimales].includes(Number(f.rowid)))
    .map((f) => f.estado),
  ['pendiente', 'pendiente', 'pendiente'],
);

console.log('Historial');
/** El PHP tiene en el historial las que aprobó sin poder (más horas, 3 decimales, dada de baja). */
const sinIndebidas = (que: string, r: unknown) => {
  const l = r as Array<{ id: number }>;
  const f = l.filter((x) => ![exceso, deBaja, decimales].includes(x.id));
  if (f.length !== l.length) {
    esperada(`${que}: el PHP muestra ${l.length - f.length} aprobada(s) que erp-node rechazó`);
  }
  return f;
};
listado('historial', sinIndebidas('historial', php('listHistorial')), await servicio.historial());
listado(
  'historial de diciembre',
  sinIndebidas(
    'historial de diciembre',
    php('listHistorial', { inicio: '2026-12-01', fin: '2026-12-31' }),
  ),
  await servicio.historial('2026-12-01', '2026-12-31'),
);

await dbPhp.end();
await dbErpPool.end();
await dbErpServicios.end();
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
limpio = true;
console.log(`\n${comparaciones} comparaciones: ${diferencias} diferencias, ${esperadas} esperadas`);
process.exit(diferencias ? 1 : 0);
