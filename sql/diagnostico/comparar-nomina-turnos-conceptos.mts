/**
 * Comparador de los conceptos de turno de nómina (T8c1): custom/nomina (TurnosApi vía
 * php/nomina-turnos-copia.php, una operación por proceso) contra erp-node (TurnosService), cada uno en
 * su COPIA y erp-node con los permisos de producción. Roles, tipo de nómina, semanas del mes, listar /
 * crear / cambiar / dar de baja conceptos. Tras cada operación compara la respuesta y las filas de
 * llx_nomina_turnos_tipo. Las correcciones (docs/pendientes-equipo.md, turnos rotativos) se marcan
 * ESPERADA y el estado se iguala (el del PHP toma el de erp-node).
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-turnos-conceptos.mts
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
const COPIA_PHP = 'mercaboy_prueba_turnos_n_php';
const COPIA_ERP = 'mercaboy_prueba_turnos_n_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `turnos-n-${process.pid}.sql`);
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
const base = new BaseNominaRepositorio(dbErp);
const turnosRepo = new TurnosRepositorio(dbErp);
const servicio = new TurnosService(
  turnosRepo,
  new CalculoTurnosService(turnosRepo, base, new ParametrosNominaService(constantes, base)),
  transacciones,
  new Reloj(),
);

/** Una llamada a TurnosApi. */
const php = (metodo: string, ruta: string, cuerpo: Record<string, unknown>) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-turnos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, ruta, cuerpo }) },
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

const estado = async (db: Pool) => ({
  conceptos: await q(
    db,
    `SELECT rowid, fk_rol, codigo, CAST(horas AS CHAR) AS horas, hora_inicio, hora_fin, aplica_almuerzo,
            hora_inicio_almuerzo, duracion_almuerzo_min, aplica_break, hora_inicio_break,
            duracion_break_min, es_laborable, descripcion, color, active
     FROM llx_nomina_turnos_tipo ORDER BY rowid`,
  ),
});

/** Tras una diferencia esperada, la copia del PHP toma los conceptos de erp-node (los correctos). */
async function igualar() {
  await dbPhp.query(`DELETE FROM ${COPIA_PHP}.llx_nomina_turnos_tipo`);
  await dbPhp.query(
    `INSERT INTO ${COPIA_PHP}.llx_nomina_turnos_tipo SELECT * FROM ${COPIA_ERP}.llx_nomina_turnos_tipo`,
  );
  for (const [db, copia] of [
    [dbPhp, COPIA_PHP],
    [dbErpPool, COPIA_ERP],
  ] as const) {
    const [f] = await q(
      db,
      `SELECT COALESCE(MAX(rowid), 0) + 1 AS n FROM ${copia}.llx_nomina_turnos_tipo`,
    );
    await db.query(`ALTER TABLE ${copia}.llx_nomina_turnos_tipo AUTO_INCREMENT = ${Number(f!.n)}`);
  }
}

/** El id del concepto activo con ese código y rol (null: general), en la copia del PHP. */
const idConcepto = async (codigo: string, rol: number | null) =>
  Number(
    (
      await q(
        dbPhp,
        `SELECT rowid FROM llx_nomina_turnos_tipo WHERE codigo = ? AND active = 1 AND fk_rol <=> ?`,
        [codigo, rol],
      )
    )[0]?.rowid ?? 0,
  );

interface Op {
  nombre: string;
  metodo: string;
  ruta: string;
  cuerpo: Record<string, unknown>;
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
): Op => ({ nombre, metodo, ruta, cuerpo, erp: () => erp(cuerpo), esperada });
const ROL = 2;
const MANANA = {
  codigo: 'MZ',
  horas: 7.5,
  hora_inicio: '06:00',
  hora_fin: '14:00',
  aplica_almuerzo: true,
  hora_inicio_almuerzo: '10:00',
  duracion_almuerzo_min: 30,
  es_laborable: true,
  descripcion: 'Mañana',
  color: '#155FBF',
};

const OPS: Array<() => Promise<Op>> = [
  async () => op('roles', 'getRoles', 'roles', {}, () => servicio.roles()),
  async () => op('tipo de nómina', 'getTipoNomina', 'tipo-nomina', {}, () => servicio.tipoNomina()),
  async () =>
    op('semanas de diciembre 2026', 'semanasMes', 'semanas-mes', { anio: 2026, mes: 12 }, (c) =>
      servicio.semanasMes(c),
    ),
  async () =>
    op('semanas de febrero 2027', 'semanasMes', 'semanas-mes', { anio: 2027, mes: 2 }, (c) =>
      servicio.semanasMes(c),
    ),
  async () =>
    op('semanas sin mes', 'semanasMes', 'semanas-mes', { anio: 2026 }, (c) =>
      servicio.semanasMes(c),
    ),
  async () =>
    op(
      'semanas del mes 13',
      'semanasMes',
      'semanas-mes',
      { anio: 2026, mes: 13 },
      (c) => servicio.semanasMes(c),
      'mes 13: 400; el PHP fallaba con una excepción de fecha (Failed to parse time string)',
    ),
  async () =>
    op('conceptos generales', 'listConceptos', 'list-conceptos', {}, (c) => servicio.conceptos(c)),
  async () =>
    op('conceptos del rol operativo', 'listConceptos', 'list-conceptos', { fk_rol: ROL }, (c) =>
      servicio.conceptos(c),
    ),
  async () =>
    op('crear concepto general', 'addConcepto', 'add-concepto', { ...MANANA }, (c) =>
      servicio.crearConcepto(c),
    ),
  async () =>
    op(
      'crear el mismo código para el rol (lo sobrescribe)',
      'addConcepto',
      'add-concepto',
      { ...MANANA, fk_rol: ROL, horas: 8, hora_fin: '14:30', descripcion: 'Mañana operativa' },
      (c) => servicio.crearConcepto(c),
    ),
  async () =>
    op('código repetido en el mismo alcance', 'addConcepto', 'add-concepto', { ...MANANA }, (c) =>
      servicio.crearConcepto(c),
    ),
  async () =>
    op(
      'crear sin almuerzo ni break, no laborable',
      'addConcepto',
      'add-concepto',
      { codigo: 'PR', horas: 0, es_laborable: false, descripcion: 'Permiso', color: '#999999' },
      (c) => servicio.crearConcepto(c),
    ),
  async () =>
    op(
      'crear con hora 25:00',
      'addConcepto',
      'add-concepto',
      { ...MANANA, codigo: 'X1', hora_fin: '25:00' },
      (c) => servicio.crearConcepto(c),
      'hora inválida: 400; el PHP la mandaba a la base',
    ),
  async () =>
    op(
      'crear sin código',
      'addConcepto',
      'add-concepto',
      { ...MANANA, codigo: '' },
      (c) => servicio.crearConcepto(c),
      'mismo rechazo y texto: 400 (error de entrada); el PHP respondía 500',
    ),
  async () =>
    op(
      'conceptos del rol operativo (con el sobrescrito)',
      'listConceptos',
      'list-conceptos',
      { fk_rol: ROL },
      (c) => servicio.conceptos(c),
    ),
  async () => {
    const id = await idConcepto('MZ', null);
    return op(
      'cambiar el general',
      'updateConcepto',
      'update-concepto',
      {
        ...MANANA,
        id,
        horas: 7,
        aplica_almuerzo: false,
        aplica_break: true,
        hora_inicio_break: '09:00',
        duracion_break_min: 15,
      },
      (c) => servicio.actualizarConcepto(c),
    );
  },
  async () =>
    op(
      'cambiar uno que no existe',
      'updateConcepto',
      'update-concepto',
      { ...MANANA, id: 99999 },
      (c) => servicio.actualizarConcepto(c),
      'mismo texto: 404; el PHP respondía 500',
    ),
  async () => {
    const id = await idConcepto('PR', null);
    return op(
      'cambiar a un código que ya existe',
      'updateConcepto',
      'update-concepto',
      { codigo: 'MZ', horas: 0, es_laborable: false, descripcion: 'Permiso', color: '#999999', id },
      (c) => servicio.actualizarConcepto(c),
    );
  },
  async () => {
    const id = await idConcepto('PR', null);
    return op('dar de baja', 'deleteConcepto', 'delete-concepto', { id }, (c) =>
      servicio.eliminarConcepto(c),
    );
  },
  async () =>
    op(
      'dar de baja uno que no existe',
      'deleteConcepto',
      'delete-concepto',
      { id: 99999 },
      (c) => servicio.eliminarConcepto(c),
      'inexistente: 404; el PHP respondía éxito',
    ),
  async () =>
    op('conceptos generales al final', 'listConceptos', 'list-conceptos', {}, (c) =>
      servicio.conceptos(c),
    ),
];

let diferencias = 0;
let iguales = 0;
let esperadas = 0;
for (const armar of OPS) {
  const o = await armar();
  const rp = php(o.metodo, o.ruta, o.cuerpo);
  const re = await erp(o.erp);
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
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(normal(a)).slice(0, 900)}\n      ERP ${JSON.stringify(normal(b)).slice(0, 900)}`,
      );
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
