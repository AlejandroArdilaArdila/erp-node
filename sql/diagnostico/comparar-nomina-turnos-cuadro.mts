/**
 * Comparador del cuadro de turnos de nómina (T8c2): custom/nomina (TurnosApi vía
 * php/nomina-turnos-copia.php, una operación por proceso) contra erp-node (TurnosService), cada uno en
 * su COPIA y erp-node con los permisos de producción. Abrir el período (genera F y novedades), guardar /
 * cambiar / quitar el turno de una celda, historial, horas manuales, vincular y limpiar el período.
 * Marca como rotativos a 83, 80 (operativos) y 78 (administrativa) en las dos copias. Tras cada
 * operación compara la respuesta y las filas de asignaciones, su log y los períodos (sin las horas de
 * registro). Las correcciones (docs/pendientes-equipo.md, turnos rotativos) se marcan ESPERADA y el
 * estado se iguala (el del PHP toma el de erp-node).
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-turnos-cuadro.mts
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
const COPIA_PHP = 'mercaboy_prueba_turnos_c_php';
const COPIA_ERP = 'mercaboy_prueba_turnos_c_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `turnos-c-${process.pid}.sql`);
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
];
const ROTATIVOS = [83, 80, 78];
for (const db of [dbPhp, dbErpPool]) {
  await db.query(
    `UPDATE llx_user_extrafields SET es_rotativo = 1 WHERE fk_object IN (${ROTATIVOS.join(',')})`,
  );
}

const estado = async (db: Pool) => ({
  asignaciones: await q(
    db,
    `SELECT rowid, fk_user, fecha, fk_turno_tipo, CAST(horas_manual AS CHAR) AS horas_manual,
            horas_manual_inicio, horas_manual_fin, fk_vacacion, fk_incapacidad, fk_licencia,
            fk_inasistencia, fk_integrostime_registro, confirmado_sin_fichaje, fk_user_confirmo,
            fk_user_creat, fk_user_modif, active, entity
     FROM llx_nomina_turnos_asignacion ORDER BY rowid`,
  ),
  log: await q(
    db,
    `SELECT rowid, fk_turnos_asignacion, fk_user, fecha_turno, accion, codigo_anterior,
            codigo_nuevo, fk_user_accion, entity
     FROM llx_nomina_turnos_asignacion_log ORDER BY rowid`,
  ),
  periodos: await q(
    db,
    `SELECT rowid, periodo_inicio, periodo_fin, vinculado, fk_user_creat, fk_user_vinculo,
            fecha_vinculo IS NOT NULL AS con_fecha_vinculo, entity
     FROM llx_nomina_turnos_periodo ORDER BY rowid`,
  ),
});

/** Tras una diferencia esperada, la copia del PHP toma las tablas del cuadro de erp-node. */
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

const H = 4; // Jornada 12h diurna (general)
const N = 2; // Turno noche
const V = 7; // Vacaciones: solo automático
const Q1 = { periodo_inicio: '2026-12-01', periodo_fin: '2026-12-15' };
const abrir = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'abrirPeriodo',
    'abrir-periodo',
    cuerpo,
    (c) => servicio.abrirPeriodo(actor, c, true),
    esperada,
  );
const guardar = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'guardarAsignacion',
    'guardar-asignacion',
    cuerpo,
    (c) => servicio.guardarAsignacion(actor, c),
    esperada,
  );
const manual = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'actualizarHorasManual',
    'actualizar-horas-manual',
    cuerpo,
    (c) => servicio.horasManual(actor, c),
    esperada,
  );
const vincular = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'toggleVinculo',
    'toggle-vinculo',
    cuerpo,
    (c) => servicio.cambiarVinculo(actor, c),
    esperada,
  );
const limpiar = (nombre: string, cuerpo: Record<string, unknown>, esperada?: string) =>
  op(
    nombre,
    'limpiarPeriodo',
    'limpiar-periodo',
    cuerpo,
    (c) => servicio.limpiarPeriodo(actor, c),
    esperada,
  );
const quitar = (nombre: string, id: number, esperada?: string) =>
  op(
    nombre,
    'eliminarAsignacion',
    'eliminar-asignacion',
    { id },
    (c) => servicio.eliminarAsignacion(actor, c),
    esperada,
  );
const historial = (nombre: string, cuerpo: Record<string, unknown>) =>
  op(nombre, 'historialCelda', 'historial-celda', cuerpo, (c) => servicio.historialCelda(c));

const OPS: Array<() => Promise<Op>> = [
  async () => op('tipo de nómina', 'getTipoNomina', 'tipo-nomina', {}, () => servicio.tipoNomina()),
  async () =>
    abrir('abrir 1.ª quincena de diciembre (ya creada)', { anio: 2026, mes: 12, subperiodo: 1 }),
  async () =>
    abrir('abrir 2.ª quincena de diciembre (nueva)', { anio: 2026, mes: 12, subperiodo: 2 }),
  async () => abrir('abrir noviembre, 2.ª quincena', { anio: 2026, mes: 11, subperiodo: 2 }),
  async () =>
    op(
      'abrir sin permiso de escritura (enero)',
      'abrirPeriodo',
      'abrir-periodo',
      { anio: 2027, mes: 1, subperiodo: 1 },
      (c) => servicio.abrirPeriodo(actor, c, false),
      undefined,
      83,
    ),
  async () =>
    guardar('asignar H a 83 el 2', { fk_user: 83, fecha: '2026-12-02', fk_turno_tipo: H }),
  async () =>
    guardar('asignar H otra vez (sin cambio)', {
      fk_user: 83,
      fecha: '2026-12-02',
      fk_turno_tipo: H,
    }),
  async () => guardar('cambiar a N', { fk_user: 83, fecha: '2026-12-02', fk_turno_tipo: N }),
  async () =>
    guardar('asignar H a 80 el 2', { fk_user: 80, fecha: '2026-12-02', fk_turno_tipo: H }),
  async () =>
    guardar('asignar H a 78 el 3', { fk_user: 78, fecha: '2026-12-03', fk_turno_tipo: H }),
  async () =>
    guardar('cambiar el F del domingo 6 a H', {
      fk_user: 80,
      fecha: '2026-12-06',
      fk_turno_tipo: H,
    }),
  async () => guardar('asignar V a mano', { fk_user: 83, fecha: '2026-12-04', fk_turno_tipo: V }),
  async () =>
    guardar(
      'fecha inválida',
      { fk_user: 83, fecha: '02/12/2026', fk_turno_tipo: H },
      'fecha inválida: 400; el PHP la mandaba a la base (500)',
    ),
  async () => guardar('sin concepto', { fk_user: 83, fecha: '2026-12-04' }),
  async () =>
    guardar('concepto inexistente', { fk_user: 83, fecha: '2026-12-04', fk_turno_tipo: 9999 }),
  async () =>
    guardar(
      'empleado inexistente',
      { fk_user: 99999, fecha: '2026-12-04', fk_turno_tipo: H },
      'empleado inexistente: 404; el PHP guardaba el turno',
    ),
  async () => historial('historial de la celda 83 / 2', { fk_user: 83, fecha: '2026-12-02' }),
  async () => historial('historial de una celda vacía', { fk_user: 83, fecha: '2026-12-05' }),
  async () =>
    manual('horas manuales en el F del domingo 13', {
      fk_user: 83,
      fecha: '2026-12-13',
      hora_inicio: '08:00',
      hora_fin: '12:30',
    }),
  async () =>
    manual('horas manuales que cruzan la medianoche', {
      fk_user: 83,
      fecha: '2026-12-02',
      hora_inicio: '22:00',
      hora_fin: '06:00',
    }),
  async () =>
    manual('quitar las horas manuales', {
      fk_user: 83,
      fecha: '2026-12-13',
      hora_inicio: '',
      hora_fin: '',
    }),
  async () =>
    manual(
      'horas manuales en un día sin turno',
      {
        fk_user: 83,
        fecha: '2026-12-05',
        hora_inicio: '08:00',
        hora_fin: '12:00',
      },
      'mismo texto: 404; el PHP respondía 500',
    ),
  async () =>
    manual(
      'horas manuales con solo la de inicio',
      { fk_user: 83, fecha: '2026-12-02', hora_inicio: '08:00', hora_fin: '' },
      'con una sola hora: 400; el PHP borraba las horas manuales sin avisar',
    ),
  async () => quitar('quitar el turno de 78 el 3', await idCelda(78, '2026-12-03')),
  async () =>
    quitar('quitar un turno que no existe', 99999, 'inexistente: 404; el PHP respondía 500'),
  async () => vincular('vincular la 1.ª quincena', { ...Q1 }),
  async () =>
    guardar('asignar en un período vinculado', {
      fk_user: 83,
      fecha: '2026-12-09',
      fk_turno_tipo: H,
    }),
  async () => quitar('quitar en un período vinculado', await idCelda(83, '2026-12-02')),
  async () => limpiar('limpiar un período vinculado', { ...Q1 }),
  async () => vincular('desvincular la 1.ª quincena', { ...Q1 }),
  async () =>
    vincular(
      'vincular un período que no existe',
      { periodo_inicio: '2030-01-01', periodo_fin: '2030-01-15' },
      'inexistente: 404; el PHP respondía 500',
    ),
  async () =>
    guardar('asignar H a 78 el 10', { fk_user: 78, fecha: '2026-12-10', fk_turno_tipo: H }),
  async () => limpiar('limpiar solo el rol operativo', { ...Q1, fk_rol: 2 }),
  async () => abrir('abrir la 1.ª quincena tras limpiar', { anio: 2026, mes: 12, subperiodo: 1 }),
  async () => limpiar('limpiar todo el período', { ...Q1 }),
  async () => limpiar('limpiar sin fechas', {}),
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
