/**
 * Comparador de la jornada horaria del empleado (T8b): custom/nomina (JornadaApi vía
 * php/nomina-jornada-copia.php, una operación por proceso, con la auditoría de integros al cerrar)
 * contra erp-node (JornadaService), cada uno en su COPIA y erp-node con los permisos de producción.
 *
 * Tras cada operación compara la respuesta (la jornada completa), las filas de llx_nomina_jornada y
 * llx_nomina_jornada_segmento, la auditoría de la pestaña Perfil de Nómina
 * (llx_integros_auditoria_cambios) y sus eventos de agenda. Las correcciones
 * (docs/pendientes-equipo.md, jornada) se marcan ESPERADA y el estado se iguala para que no
 * arrastren las siguientes.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-jornada.mts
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
const { AuditoriaUsuarioNominaRepositorio } =
  await import('../../libs/domain/src/nomina/perfil/auditoria-usuario-nomina.repositorio.js');
const { AuditoriaUsuarioNominaService } =
  await import('../../libs/domain/src/nomina/perfil/auditoria-usuario-nomina.service.js');
const { JornadaRepositorio } =
  await import('../../libs/domain/src/nomina/jornada/jornada.repositorio.js');
const { JornadaService } = await import('../../libs/domain/src/nomina/jornada/jornada.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_jornada_php';
const COPIA_ERP = 'mercaboy_prueba_jornada_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `jornada-${process.pid}.sql`);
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
  ...(env.SIN_GRANT_NUEVO ? [] : ['sql/2026-12-09_nomina-jornada-borrar.sql']),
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
/** BaseNominaRepositorio recuerda las tablas que encontró: uno nuevo al quitar integrosac. */
const nuevoServicio = () =>
  new JornadaService(
    new JornadaRepositorio(dbErp, new BaseNominaRepositorio(dbErp)),
    new AuditoriaUsuarioNominaService(new AuditoriaUsuarioNominaRepositorio(dbErp), constantes),
    transacciones,
    new Reloj(),
  );
let servicio = nuevoServicio();
const admin = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 } as never;

const EMPLEADO = 78;
const OTRO = 79;
// Perfiles de horario de integrosac (mercaboy no lo tiene: sin estas tablas el PHP no ve la jornada;
// se prueba al final). Oficina cabe en la semana hábil; Domingos no.
const INTEGROSAC = `
  CREATE TABLE llx_iac_schedule_profile (rowid INT NOT NULL AUTO_INCREMENT, label VARCHAR(255) NOT NULL,
    description TEXT, active TINYINT(1) NOT NULL DEFAULT 1,
    date_created DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, fk_user_create INT, PRIMARY KEY (rowid));
  CREATE TABLE llx_iac_schedule_segment (rowid INT NOT NULL AUTO_INCREMENT, fk_profile INT NOT NULL,
    day_of_week TINYINT(1) NOT NULL, time_start TIME NOT NULL, time_end TIME NOT NULL, PRIMARY KEY (rowid));
  INSERT INTO llx_iac_schedule_profile (rowid, label) VALUES (1, 'Oficina'), (2, 'Domingos');
  INSERT INTO llx_iac_schedule_segment (fk_profile, day_of_week, time_start, time_end) VALUES
    (1, 1, '08:00', '12:00'), (1, 1, '14:00', '18:00'), (1, 2, '08:00', '12:00'),
    (1, 3, '08:00', '12:00'), (1, 4, '08:00', '12:00'), (1, 5, '08:00', '17:00'),
    (2, 0, '08:00', '14:00'), (2, 6, '08:00', '14:00');`;
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync('mysql', [...mysqlArgs, copia, '-e', INTEGROSAC], { env: mysqlEnv });
}
const max = async (tabla: string, col = 'rowid') =>
  Number((await q(dbPhp, `SELECT COALESCE(MAX(${col}), 0) AS m FROM ${tabla}`))[0]!.m);
const desdeAud = await max('llx_integros_auditoria_cambios');
const desdeEvento = await max('llx_actioncomm', 'id');

/** Una llamada a JornadaApi; el 422 de assign-profile llega con echo + exit y el código en stderr. */
const php = (metodo: string, ruta: string, cuerpo: Record<string, unknown>) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-jornada-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, ruta, cuerpo }) },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  const salida = r.stdout.toString().trim().split('\n').pop() ?? 'null';
  const http = /HTTP (\d+)/.exec(r.stderr.toString())?.[1];
  const v = JSON.parse(salida.slice(salida.indexOf('{'))) as Record<string, unknown>;
  return http ? { excepcion: Number(http), ...v } : v;
};
/** La respuesta de erp-node, o su error (HttpException) con el código. */
const erp = async (f: () => Promise<unknown>): Promise<Record<string, unknown>> => {
  try {
    return (await f()) as Record<string, unknown>;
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
  jornadas: await q(
    db,
    'SELECT rowid, fk_user, fk_iac_profile, active FROM llx_nomina_jornada ORDER BY rowid',
  ),
  franjas: await q(
    db,
    `SELECT rowid, fk_jornada, day_of_week, time_start, time_end FROM llx_nomina_jornada_segmento
     ORDER BY rowid`,
  ),
  auditoria: (
    await q(
      db,
      `SELECT modulo, card, elementtype, fk_element, fk_actioncomm IS NOT NULL AS con_evento, fk_user,
              cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid`,
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
  eventos: await q(
    db,
    `SELECT code, label, note, fk_element, elementtype, fk_user_author, fk_user_action, percent,
            entity, (SELECT COUNT(*) FROM llx_actioncomm_resources r WHERE r.fk_actioncomm = a.id) AS recursos
     FROM llx_actioncomm a WHERE id > ? ORDER BY id`,
    [desdeEvento],
  ),
});

/**
 * Tras una diferencia esperada, lleva a la copia del PHP la jornada como quedó en erp-node (la
 * correcta): así una franja inválida que el PHP guardó no arrastra las comparaciones siguientes.
 */
async function igualar() {
  await dbPhp.query(`DELETE FROM ${COPIA_PHP}.llx_nomina_jornada_segmento`);
  await dbPhp.query(`DELETE FROM ${COPIA_PHP}.llx_nomina_jornada`);
  await dbPhp.query(
    `INSERT INTO ${COPIA_PHP}.llx_nomina_jornada SELECT * FROM ${COPIA_ERP}.llx_nomina_jornada`,
  );
  await dbPhp.query(
    `INSERT INTO ${COPIA_PHP}.llx_nomina_jornada_segmento
     SELECT * FROM ${COPIA_ERP}.llx_nomina_jornada_segmento`,
  );
  // Los ids que el PHP gastó en filas que erp-node rechazó no deben correr los siguientes
  for (const tabla of ['llx_nomina_jornada', 'llx_nomina_jornada_segmento']) {
    for (const [db, copia] of [
      [dbPhp, COPIA_PHP],
      [dbErpPool, COPIA_ERP],
    ] as const) {
      const [f] = await q(db, `SELECT COALESCE(MAX(rowid), 0) + 1 AS n FROM ${copia}.${tabla}`);
      await db.query(`ALTER TABLE ${copia}.${tabla} AUTO_INCREMENT = ${Number(f!.n)}`);
    }
  }
}

/** La franja (rowid) del día y la hora de inicio, en la copia del PHP (las dos tienen los mismos). */
const franja = async (dia: number, inicio: string) =>
  Number(
    (
      await q(
        dbPhp,
        `SELECT s.rowid FROM llx_nomina_jornada_segmento s
         JOIN llx_nomina_jornada j ON j.rowid = s.fk_jornada
         WHERE j.fk_user = ? AND s.day_of_week = ? AND s.time_start = ?`,
        [EMPLEADO, dia, `${inicio}:00`],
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
const agregar = (
  nombre: string,
  u: number,
  dia: number,
  ini: string,
  fin: string,
  esperada?: string,
): Op => ({
  nombre,
  metodo: 'addSegmento',
  ruta: 'add-segmento',
  cuerpo: { user_id: u, day_of_week: dia, time_start: ini, time_end: fin },
  erp: () => servicio.agregarFranja(admin, u, { day_of_week: dia, time_start: ini, time_end: fin }),
  esperada,
});

const SIN_IAC =
  'sin las tablas de integrosac (mercaboy) el PHP no ve la jornada: responde vacía y la segunda franja falla con Duplicate entry';
const OPS: Array<() => Promise<Op>> = [
  async () => ({
    nombre: 'ver sin jornada',
    metodo: 'getJornada',
    ruta: 'get',
    cuerpo: { user_id: EMPLEADO },
    erp: () => servicio.ver(admin, EMPLEADO),
  }),
  async () => agregar('agregar lunes 08:00–12:00 (crea la jornada)', EMPLEADO, 1, '08:00', '12:00'),
  async () => agregar('agregar lunes 14:00–18:00', EMPLEADO, 1, '14:00', '18:00'),
  async () => agregar('agregar martes 08:00–12:00', EMPLEADO, 2, '08:00', '12:00'),
  async () => agregar('agregar sábado 07:00–13:00', EMPLEADO, 6, '07:00', '13:00'),
  async () =>
    agregar(
      'agregar lunes 11:00–13:00 (se cruza)',
      EMPLEADO,
      1,
      '11:00',
      '13:00',
      'cruce con otra franja del día: 409; el PHP la guardaba y las horas se contaban dos veces',
    ),
  async () =>
    agregar(
      'agregar domingo (día no permitido)',
      EMPLEADO,
      0,
      '08:00',
      '10:00',
      'mismo rechazo y texto: 400 (error de entrada); el PHP respondía 500',
    ),
  async () =>
    agregar(
      'agregar con hora 25:00',
      EMPLEADO,
      3,
      '08:00',
      '25:00',
      'hora inválida: 400; el PHP la mandaba a la base',
    ),
  async () =>
    agregar(
      'agregar que termina antes de empezar',
      EMPLEADO,
      3,
      '12:00',
      '08:00',
      'fin antes del inicio: 400; el PHP la guardaba',
    ),
  async () => {
    const id = await franja(1, '08:00');
    return {
      nombre: 'cambiar lunes 08:00–12:00 a 08:00–12:30',
      metodo: 'updateSegmento',
      ruta: 'update-segmento',
      cuerpo: {
        user_id: EMPLEADO,
        segment_id: id,
        day_of_week: 1,
        time_start: '08:00',
        time_end: '12:30',
      },
      erp: () =>
        servicio.modificarFranja(admin, EMPLEADO, id, {
          day_of_week: 1,
          time_start: '08:00',
          time_end: '12:30',
        }),
    };
  },
  async () => {
    const id = await franja(2, '08:00');
    return {
      nombre: 'cambiar una franja diciendo que es de otro empleado',
      metodo: 'updateSegmento',
      ruta: 'update-segmento',
      cuerpo: {
        user_id: OTRO,
        segment_id: id,
        day_of_week: 2,
        time_start: '09:00',
        time_end: '12:00',
      },
      erp: () =>
        servicio.modificarFranja(admin, OTRO, id, {
          day_of_week: 2,
          time_start: '09:00',
          time_end: '12:00',
        }),
      esperada: 'franja de otro empleado: 404; el PHP respondía éxito sin hacer nada',
    };
  },
  async () => {
    const id = await franja(2, '08:00');
    return {
      nombre: 'eliminar una franja diciendo que es de otro empleado',
      metodo: 'deleteSegmento',
      ruta: 'delete-segmento',
      cuerpo: { user_id: OTRO, segment_id: id },
      erp: () => servicio.eliminarFranja(admin, OTRO, id),
      esperada: 'franja de otro empleado: 404; el PHP respondía éxito sin hacer nada',
    };
  },
  async () => {
    const id = await franja(2, '08:00');
    return {
      nombre: 'eliminar martes 08:00–12:00',
      metodo: 'deleteSegmento',
      ruta: 'delete-segmento',
      cuerpo: { user_id: EMPLEADO, segment_id: id },
      erp: () => servicio.eliminarFranja(admin, EMPLEADO, id),
    };
  },
  async () => ({
    nombre: 'desactivar',
    metodo: 'toggle',
    ruta: 'toggle',
    cuerpo: { user_id: EMPLEADO, active: 0 },
    erp: () => servicio.cambiarActiva(admin, EMPLEADO, { active: 0 }),
  }),
  async () => ({
    nombre: 'activar',
    metodo: 'toggle',
    ruta: 'toggle',
    cuerpo: { user_id: EMPLEADO, active: 1 },
    erp: () => servicio.cambiarActiva(admin, EMPLEADO, { active: true }),
  }),
  async () => ({
    nombre: 'activar otro empleado sin jornada (la crea)',
    metodo: 'toggle',
    ruta: 'toggle',
    cuerpo: { user_id: OTRO, active: 1 },
    erp: () => servicio.cambiarActiva(admin, OTRO, { active: 1 }),
  }),
  async () => ({
    nombre: 'asignar un perfil de horario que no existe',
    metodo: 'assignProfile',
    ruta: 'assign-profile',
    cuerpo: { user_id: EMPLEADO, profile_id: 3 },
    erp: () => servicio.asignarPerfil(admin, EMPLEADO, { profile_id: 3 }),
    esperada: 'perfil inexistente (sin integrosac en mercaboy): 404; el PHP lo guardaba',
  }),
  async () => ({
    nombre: 'asignar el perfil Oficina',
    metodo: 'assignProfile',
    ruta: 'assign-profile',
    cuerpo: { user_id: EMPLEADO, profile_id: 1 },
    erp: () => servicio.asignarPerfil(admin, EMPLEADO, { profile_id: 1 }),
  }),
  async () => ({
    nombre: 'ver con perfil (calendario del perfil)',
    metodo: 'getJornada',
    ruta: 'get',
    cuerpo: { user_id: EMPLEADO },
    erp: () => servicio.ver(admin, EMPLEADO),
  }),
  async () => ({
    nombre: 'asignar un perfil con domingo (fuera de la semana hábil)',
    metodo: 'assignProfile',
    ruta: 'assign-profile',
    cuerpo: { user_id: EMPLEADO, profile_id: 2 },
    erp: () => servicio.asignarPerfil(admin, EMPLEADO, { profile_id: 2 }),
  }),
  async () =>
    agregar(
      'agregar una franja teniendo perfil (pasa a franjas propias)',
      EMPLEADO,
      4,
      '09:00',
      '11:00',
    ),
  async () => ({
    nombre: 'asignar otra vez el perfil Oficina',
    metodo: 'assignProfile',
    ruta: 'assign-profile',
    cuerpo: { user_id: EMPLEADO, profile_id: 1 },
    erp: () => servicio.asignarPerfil(admin, EMPLEADO, { profile_id: 1 }),
  }),
  async () => ({
    nombre: 'volver a franjas propias (perfil null)',
    metodo: 'assignProfile',
    ruta: 'assign-profile',
    cuerpo: { user_id: EMPLEADO, profile_id: null },
    erp: () => servicio.asignarPerfil(admin, EMPLEADO, { profile_id: null }),
  }),
  async () => ({
    nombre: 'ver con franjas',
    metodo: 'getJornada',
    ruta: 'get',
    cuerpo: { user_id: EMPLEADO },
    erp: () => servicio.ver(admin, EMPLEADO),
  }),
  async () => ({
    nombre: 'reiniciar (quita franjas y perfil)',
    metodo: 'resetJornada',
    ruta: 'reset',
    cuerpo: { user_id: EMPLEADO },
    erp: () => servicio.reiniciar(admin, EMPLEADO),
  }),
  async () => {
    // Como en mercaboy: sin integrosac el PHP no encuentra la jornada (su consulta une la tabla de
    // perfiles) y la segunda franja choca con la jornada que ya existe.
    for (const copia of [COPIA_PHP, COPIA_ERP]) {
      execFileSync(
        'mysql',
        [
          ...mysqlArgs,
          copia,
          '-e',
          'DROP TABLE llx_iac_schedule_segment, llx_iac_schedule_profile',
        ],
        { env: mysqlEnv },
      );
    }
    servicio = nuevoServicio(); // como la API arrancando en un mercaboy sin integrosac
    return agregar(
      'sin integrosac: agregar lunes 08:00–12:00',
      EMPLEADO,
      1,
      '08:00',
      '12:00',
      SIN_IAC,
    );
  },
  async () =>
    agregar('sin integrosac: agregar martes 08:00–12:00', EMPLEADO, 2, '08:00', '12:00', SIN_IAC),
  async () => ({
    nombre: 'sin integrosac: ver',
    metodo: 'getJornada',
    ruta: 'get',
    cuerpo: { user_id: EMPLEADO },
    erp: () => servicio.ver(admin, EMPLEADO),
    esperada: SIN_IAC,
  }),
  async () => ({
    nombre: 'ver un usuario que no existe',
    metodo: 'getJornada',
    ruta: 'get',
    cuerpo: { user_id: 999999 },
    erp: () => servicio.ver(admin, 999999),
    esperada: 'usuario inexistente: 404; el PHP devolvía una jornada vacía',
  }),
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
  for (const db of [dbPhp, dbErpPool]) {
    await db.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
    await db.query('DELETE FROM llx_actioncomm_resources WHERE fk_actioncomm > ?', [desdeEvento]);
    await db.query('DELETE FROM llx_actioncomm WHERE id > ?', [desdeEvento]);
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
