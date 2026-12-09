/**
 * Comparador del fichaje y el exceso semanal de turnos de nómina (T8c3): custom/nomina (TurnosApi
 * vía php/nomina-turnos-copia.php, una operación por proceso) contra erp-node (TurnosService y
 * CalculoTurnosService), cada uno en su COPIA y erp-node con los permisos de producción. Informe de
 * fichaje, marcaciones de un día, confirmar un día sin fichaje, exceso semanal (consultar y
 * confirmar, también sobre una semana ya confirmada) y los recargos de los rotativos para la
 * liquidación. Marca como rotativos a 83, 80 y 78 e inserta las mismas marcaciones de integrostime
 * en las dos copias. Tras cada operación compara la respuesta y las filas de asignaciones, su log,
 * los períodos y los excesos confirmados (sin las horas de registro). Las correcciones
 * (docs/pendientes-equipo.md, turnos rotativos) se marcan ESPERADA y el estado se iguala.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-turnos-fichaje.mts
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
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { ParametrosNominaService } =
  await import('../../libs/domain/src/nomina/comun/parametros-nomina.service.js');
const { TurnosRepositorio } =
  await import('../../libs/domain/src/nomina/turnos/turnos.repositorio.js');
const { TurnosService } = await import('../../libs/domain/src/nomina/turnos/turnos.service.js');
const { CalculoTurnosService } =
  await import('../../libs/domain/src/nomina/turnos/calculo-turnos.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_turnos_f_php';
const COPIA_ERP = 'mercaboy_prueba_turnos_f_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `turnos-f-${process.pid}.sql`);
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
// SIN_GRANT_NUEVO=1 corre sin 2026-12-09_nomina-turnos-exceso.sql: confirmar el exceso falla
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-08_nomina-escrituras.sql',
  ...(env.SIN_GRANT_NUEVO ? [] : ['sql/2026-12-09_nomina-turnos-exceso.sql']),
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
const base = new BaseNominaRepositorio(dbErp);
const turnosRepo = new TurnosRepositorio(dbErp);
const calculo = new CalculoTurnosService(
  turnosRepo,
  base,
  new ParametrosNominaService(constantes, base),
);
const servicio = new TurnosService(turnosRepo, calculo, transacciones, new Reloj());

/** Una llamada a TurnosApi. */
const php = (metodo: string, ruta: string, cuerpo: Record<string, unknown>, usuario = 1) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-turnos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, ruta, cuerpo, usuario }) },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  const salida = r.stdout.toString().trim().split('\n').pop() ?? 'null';
  const v = JSON.parse(salida) as unknown;
  return (Array.isArray(v) ? { lista: v } : v) as Record<string, unknown>;
};
/** La respuesta de erp-node, o su error (HttpException) con el código. */
const erp = async (f: () => Promise<unknown>): Promise<Record<string, unknown>> => {
  try {
    const v = await f();
    return (Array.isArray(v) ? { lista: v } : v) as Record<string, unknown>;
  } catch (e) {
    const r = (e as { getResponse?: () => unknown }).getResponse?.();
    if (r) return { excepcion: (e as { getStatus: () => number }).getStatus(), ...(r as object) };
    throw e;
  }
};
/** Las asignaciones del período por id: la pantalla las ubica por empleado y día, no por orden. */
const ordenar = (r: Record<string, unknown>) =>
  Array.isArray(r.asignaciones)
    ? {
        ...r,
        asignaciones: [...(r.asignaciones as Array<{ id: number }>)].sort(
          (a, b) => Number(a.id) - Number(b.id),
        ),
      }
    : r;
/** La primera ruta donde dos valores normalizados difieren. */
const primeraDiferencia = (a: unknown, b: unknown, ruta = ''): string | null => {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = primeraDiferencia(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
        `${ruta}.${k}`,
      );
      if (d) return d;
    }
  }
  return `${ruta}: PHP ${JSON.stringify(a)?.slice(0, 300)} · ERP ${JSON.stringify(b)?.slice(0, 300)}`;
};
const resumen = (r: Record<string, unknown>) =>
  'excepcion' in r
    ? `rechazada ${String(r.excepcion)}: ${String(r.msg ?? r.error ?? r.message)}`
    : 'aceptada';

/** Números y booleanos a texto: PHP y erp-node escriben distinto los tipos, no los valores. */
const normal = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(normal)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, normal((v as Record<string, unknown>)[k])]),
        )
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(typeof v === 'boolean' ? Number(v) : v)
        : v;

const TABLAS = [
  'nomina_turnos_asignacion',
  'nomina_turnos_asignacion_log',
  'nomina_turnos_periodo',
  'nomina_turnos_exceso_semana',
];
const ROTATIVOS = [83, 80, 78];
// Marcaciones de integrostime (1 entrada, 4 salida), iguales en las dos copias
const MARCAS: Array<[number, number, string]> = [
  [83, 1, '2026-12-07 05:58:00'],
  [83, 4, '2026-12-07 18:05:00'],
  [83, 1, '2026-12-08 06:00:00'],
  [83, 4, '2026-12-08 18:00:00'],
  [83, 1, '2026-12-10 06:00:00'],
  [83, 4, '2026-12-10 18:00:00'],
  [83, 1, '2026-12-11 06:00:00'],
  [83, 4, '2026-12-11 18:00:00'],
  [80, 1, '2026-12-07 06:00:00'],
  [80, 1, '2026-12-09 21:55:00'],
  [80, 4, '2026-12-10 06:02:00'],
  [78, 1, '2026-12-08 09:00:00'],
];
for (const db of [dbPhp, dbErpPool]) {
  await db.query(
    `UPDATE llx_user_extrafields SET es_rotativo = 1 WHERE fk_object IN (${ROTATIVOS.join(',')})`,
  );
  for (const [u, tipo, f] of MARCAS) {
    await db.query(
      `INSERT INTO llx_integrostime_registro (fk_user, tipo, fecha_hora, origen, status, date_creation, observaciones, fk_user_creat)
       VALUES (?, ?, ?, 'web', 1, ?, ?, 1)`,
      [u, tipo, f, f, tipo === 1 ? 'Entrada de prueba' : null],
    );
  }
}

const estado = async (db: Pool) => ({
  asignaciones: await q(
    db,
    `SELECT rowid, fk_user, fecha, fk_turno_tipo, CAST(horas_manual AS CHAR) AS horas_manual,
            fk_integrostime_registro, confirmado_sin_fichaje, fk_user_confirmo,
            fecha_confirmo IS NOT NULL AS con_fecha_confirmo, fk_user_creat, fk_user_modif, active
     FROM llx_nomina_turnos_asignacion ORDER BY rowid`,
  ),
  log: await q(
    db,
    `SELECT rowid, fk_turnos_asignacion, fk_user, fecha_turno, accion, codigo_anterior,
            codigo_nuevo, fk_user_accion
     FROM llx_nomina_turnos_asignacion_log ORDER BY rowid`,
  ),
  periodos: await q(
    db,
    `SELECT rowid, periodo_inicio, periodo_fin, vinculado, fk_user_vinculo
     FROM llx_nomina_turnos_periodo ORDER BY rowid`,
  ),
  excesos: await q(
    db,
    `SELECT rowid, fk_user, semana_inicio, CAST(horas_calculadas AS CHAR) AS horas_calculadas,
            CAST(horas AS CHAR) AS horas, detalle, nota, fk_user_confirmo,
            fecha_confirmo IS NOT NULL AS con_fecha, entity
     FROM llx_nomina_turnos_exceso_semana ORDER BY rowid`,
  ),
});

/** Tras una diferencia esperada, la copia del PHP toma las tablas de erp-node. */
async function igualar() {
  for (const tabla of TABLAS) {
    await dbPhp.query(`DELETE FROM ${COPIA_PHP}.llx_${tabla}`);
    await dbPhp.query(
      `INSERT INTO ${COPIA_PHP}.llx_${tabla} SELECT * FROM ${COPIA_ERP}.llx_${tabla}`,
    );
    for (const [db, copia] of [
      [dbPhp, COPIA_PHP],
      [dbErpPool, COPIA_ERP],
    ] as const) {
      const [f] = await q(db, `SELECT COALESCE(MAX(rowid), 0) + 1 AS n FROM ${copia}.llx_${tabla}`);
      await db.query(`ALTER TABLE ${copia}.llx_${tabla} AUTO_INCREMENT = ${Number(f!.n)}`);
    }
  }
}

/** El id del turno activo de un empleado en un día, en la copia del PHP. */
const idCelda = async (usuario: number, fecha: string) =>
  Number(
    (
      await q(
        dbPhp,
        `SELECT rowid FROM llx_nomina_turnos_asignacion
         WHERE fk_user = ? AND fecha = ? AND active = 1 ORDER BY rowid LIMIT 1`,
        [usuario, fecha],
      )
    )[0]?.rowid ?? 0,
  );

const actor = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 } as never;
interface Op {
  nombre: string;
  metodo: string;
  ruta: string;
  cuerpo: Record<string, unknown>;
  usuario?: number;
  erp: () => Promise<unknown>;
  esperada?: string;
}
const op = (
  nombre: string,
  metodo: string,
  ruta: string,
  cuerpo: Record<string, unknown>,
  erp: (c: Record<string, unknown>) => Promise<unknown>,
  esperada?: string,
  usuario?: number,
): Op => ({ nombre, metodo, ruta, cuerpo, erp: () => erp(cuerpo), esperada, usuario });

const H = 4; // Jornada 12h diurna
const N = 2; // Turno noche 22:00 – 06:00
const Q1 = { inicio: '2026-12-01', fin: '2026-12-15' };
const guardar = (nombre: string, cuerpo: Record<string, unknown>) =>
  op(nombre, 'guardarAsignacion', 'guardar-asignacion', cuerpo, (c) =>
    servicio.guardarAsignacion(actor, c),
  );
const informe = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'informeFichaje',
    'informe-fichaje',
    cuerpo,
    (c) => servicio.informeFichaje(c),
    esperada,
  );
const marcaciones = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'marcacionesDia',
    'marcaciones-dia',
    cuerpo,
    (c) => servicio.marcacionesDia(c),
    esperada,
  );
const sinFichaje = (nombre: string, id: number, esperada?: string) =>
  op(
    nombre,
    'confirmarSinFichaje',
    'confirmar-sin-fichaje',
    { id },
    (c) => servicio.confirmarSinFichaje(actor, c),
    esperada,
  );
const exceso = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(nombre, 'excesoSemana', 'exceso-semana', cuerpo, (c) => servicio.excesoSemana(c), esperada);
const confirmarExceso = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'confirmarExcesoSemana',
    'confirmar-exceso-semana',
    cuerpo,
    (c) => servicio.confirmarExcesoSemana(actor, c),
    esperada,
  );
const recargos = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'recargosRotativos',
    'recargos-rotativos',
    cuerpo,
    (c) => calculo.recargosRotativos(c),
    esperada,
  );

const OPS: Array<() => Promise<Op>> = [
  async () =>
    op(
      'abrir la 1.ª quincena de diciembre',
      'abrirPeriodo',
      'abrir-periodo',
      { anio: 2026, mes: 12, subperiodo: 1 },
      (c) => servicio.abrirPeriodo(actor, c, true),
    ),
  ...['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'].map(
    (f) => async () =>
      guardar(`H a 83 el ${f.slice(8)}`, { fk_user: 83, fecha: f, fk_turno_tipo: H }),
  ),
  async () => guardar('H a 80 el 07', { fk_user: 80, fecha: '2026-12-07', fk_turno_tipo: H }),
  async () => guardar('N a 80 el 09', { fk_user: 80, fecha: '2026-12-09', fk_turno_tipo: N }),
  async () =>
    informe(
      'informe de fichaje de la quincena',
      { ...Q1 },
      'un día sin entrada no toma la salida del día siguiente; el PHP se la asignaba',
    ),
  async () =>
    informe('informe de fichaje de una semana sin turnos', {
      inicio: '2027-03-01',
      fin: '2027-03-07',
    }),
  async () => informe('informe sin fin', { inicio: '2026-12-01' }),
  async () => marcaciones('marcaciones de 83 el 07', { fk_user: 83, fecha: '2026-12-07' }),
  async () =>
    marcaciones('marcaciones del turno noche de 80 el 09', { fk_user: 80, fecha: '2026-12-09' }),
  async () =>
    marcaciones(
      'marcaciones de un día sin marcas',
      { fk_user: 83, fecha: '2026-12-09' },
      'sin entrada ese día: lista vacía; el PHP mostraba la entrada y la salida del día siguiente',
    ),
  async () => marcaciones('marcaciones sin fecha', { fk_user: 83 }),
  async () => sinFichaje('confirmar sin fichaje el 09 de 83', await idCelda(83, '2026-12-09')),
  async () => sinFichaje('confirmar sin fichaje un día fichado', await idCelda(83, '2026-12-07')),
  async () => sinFichaje('confirmar sin fichaje un F', await idCelda(80, '2026-12-06')),
  async () =>
    sinFichaje(
      'confirmar sin fichaje uno que no existe',
      99999,
      'mismo texto: 404; el PHP respondía 400',
    ),
  async () => exceso('exceso semanal de 83', { fk_user: 83, ...Q1 }),
  async () => exceso('exceso semanal de 80', { fk_user: 80, ...Q1 }),
  async () => exceso('exceso sin empleado', { ...Q1 }),
  async () =>
    confirmarExceso('confirmar 6 h del exceso de 83', {
      fk_user: 83,
      semana_inicio: '2026-12-07',
      horas: 6,
      nota: 'Inventario de fin de año',
    }),
  async () =>
    confirmarExceso('cambiar la confirmación a 4,5 h (la semana ya estaba confirmada)', {
      fk_user: 83,
      semana_inicio: '2026-12-09',
      horas: 4.5,
      nota: '',
    }),
  async () =>
    confirmarExceso('confirmar más horas que el exceso', {
      fk_user: 83,
      semana_inicio: '2026-12-07',
      horas: 30,
    }),
  async () =>
    confirmarExceso('confirmar en una semana sin exceso', {
      fk_user: 80,
      semana_inicio: '2026-12-07',
      horas: 1,
    }),
  async () => confirmarExceso('confirmar sin horas', { fk_user: 83, semana_inicio: '2026-12-07' }),
  async () =>
    exceso(
      'exceso de 83 ya confirmado',
      { fk_user: 83, ...Q1 },
      'fecha de la confirmación en hora local; el PHP la guardaba en UTC (el servidor no tiene zona horaria)',
    ),
  async () =>
    op(
      'abrir la quincena con el exceso confirmado',
      'abrirPeriodo',
      'abrir-periodo',
      { anio: 2026, mes: 12, subperiodo: 1 },
      (c) => servicio.abrirPeriodo(actor, c, true),
    ),
  async () => recargos('recargos de 83 y 80', { fk_users: [83, 80], ...Q1 }),
  async () => recargos('recargos sin empleados', { ...Q1 }),
  async () =>
    op(
      'vincular la quincena',
      'toggleVinculo',
      'toggle-vinculo',
      { periodo_inicio: Q1.inicio, periodo_fin: Q1.fin },
      (c) => servicio.cambiarVinculo(actor, c),
    ),
  async () =>
    confirmarExceso('confirmar exceso en un período vinculado', {
      fk_user: 83,
      semana_inicio: '2026-12-07',
      horas: 2,
    }),
  async () =>
    sinFichaje('confirmar sin fichaje en un período vinculado', await idCelda(83, '2026-12-10')),
];

let diferencias = 0;
let iguales = 0;
let esperadas = 0;
for (const armar of OPS) {
  const o = await armar();
  const rp = ordenar(php(o.metodo, o.ruta, o.cuerpo, o.usuario));
  const re = ordenar(await erp(o.erp));
  const sp = await estado(dbPhp);
  const se = await estado(dbErpPool);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(normal(sp[k])) !== JSON.stringify(normal(se[k])),
  );
  const ambosOk = !('excepcion' in rp) && !('excepcion' in re);
  const mismaRespuesta = ambosOk
    ? JSON.stringify(normal(rp)) === JSON.stringify(normal(re))
    : 'excepcion' in rp && 'excepcion' in re && rp.excepcion === re.excepcion;
  if (!mismaRespuesta) distintos.push('respuesta' as never);
  const detalle = () => {
    console.log(`    PHP ${resumen(rp)}\n    ERP ${resumen(re)}`);
    for (const k of distintos) {
      const a = k === ('respuesta' as never) ? rp : sp[k];
      const b = k === ('respuesta' as never) ? re : se[k];
      console.log(`    ${k} ${primeraDiferencia(normal(a), normal(b))}`);
    }
  };
  if (distintos.length === 0) {
    iguales++;
    console.log(`  igual      ${o.nombre}: ${resumen(re)}`);
  } else if (o.esperada) {
    esperadas++;
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${resumen(rp)} · ERP ${resumen(re)} [${distintos.join(', ')}] — ${o.esperada}`,
    );
    if (env.DETALLE) detalle();
    await igualar();
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}`);
    detalle();
    await igualar();
  }
}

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
console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
process.exit(diferencias ? 1 : 0);
