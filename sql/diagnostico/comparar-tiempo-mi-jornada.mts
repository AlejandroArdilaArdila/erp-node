/**
 * Comparador de "Mi jornada" de Control de tiempo: la clase real IntegrosTime
 * (registrarMarcacion, permitirSiguienteSinRestriccion, getSiguienteTipoPermitido,
 * getHoraEsperadaTipo y calcularHorasDia, por php/tiempo-marcar-copia.php) contra erp-node
 * (MiJornadaService), cada uno en su COPIA y erp-node con los permisos de producción más
 * sql/2026-12-10_tiempo-registros.sql y sql/2026-12-10_tiempo-marcar.sql.
 *
 * Las dos copias reciben las mismas marcaciones a las mismas horas (el PHP con fecha_hora, erp-node
 * con un reloj fijo): un empleado de horario fijo (ventana, secuencia, almuerzo, anti-rebote,
 * alertas, dos turnos el mismo día), un rotativo que elige su turno de noche y sale al día
 * siguiente, y la excepción "¿Emergencia?" completada por la siguiente marcación. Compara cada
 * respuesta, el siguiente tipo, las horas esperadas, las horas del día y las filas guardadas.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tiempo-mi-jornada.mts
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
const { TurnosRepositorio } =
  await import('../../libs/domain/src/nomina/turnos/turnos.repositorio.js');
const { TurnosService } = await import('../../libs/domain/src/nomina/turnos/turnos.service.js');
const { CalculoTurnosService } =
  await import('../../libs/domain/src/nomina/turnos/calculo-turnos.service.js');
const { MiJornadaRepositorio } =
  await import('../../libs/domain/src/control-tiempo/mi-jornada.repositorio.js');
const { MiJornadaService } =
  await import('../../libs/domain/src/control-tiempo/mi-jornada.service.js');
const { RegistrosTiempoRepositorio } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.repositorio.js');
const { formatearFechaHora, leerFechaHora } = await import('../../libs/shared/src/tiempo/reloj.js');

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
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpAdmin = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const conScript = env.SIN_SCRIPT
  ? ['sql/2026-12-10_tiempo-registros.sql']
  : ['sql/2026-12-10_tiempo-registros.sql', 'sql/2026-12-10_tiempo-marcar.sql'];
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, conScript);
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

// ── erp-node con un reloj que el comparador fija antes de cada operación.
let instante: string | null = null;
const reloj = { ahora: () => (instante ? leerFechaHora(instante) : new Date()) };
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const base = new BaseNominaRepositorio(dbErp);
const turnosRepo = new TurnosRepositorio(dbErp);
const turnos = new TurnosService(
  turnosRepo,
  new CalculoTurnosService(turnosRepo, base, new ParametrosNominaService(constantes, base)),
  transacciones,
  reloj as never,
);
const correo = { remitente: async () => '', enviar: async () => undefined };
const servicio = new MiJornadaService(
  new MiJornadaRepositorio(dbErp),
  new RegistrosTiempoRepositorio(dbErp),
  transacciones,
  reloj as never,
  constantes,
  correo as never,
  turnos,
);

/** El servidor del ERP actual no tiene zona horaria (UTC); `zona` permite correrlo en la local. */
const php = (o: Record<string, unknown>, zona = 'UTC'): Record<string, unknown> => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      `date.timezone=${zona}`,
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tiempo-marcar-copia.php',
    ],
    {
      env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify(o) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as Record<
    string,
    unknown
  >;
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
    console.log(
      `  ~ ${nombre} (ESPERADA: ${esperada})\n      PHP ${ja.slice(0, 400)}\n      ERP ${jb.slice(0, 400)}`,
    );
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  }
};

// ── Siembra igual en las dos copias.
const libres = (
  await q(
    dbPhp,
    `SELECT u.rowid FROM llx_user u
     WHERE u.statut = 1 AND u.rowid > 1
       AND NOT EXISTS (SELECT 1 FROM llx_integrostime_dispositivo_empleado d
                       WHERE d.fk_user = u.rowid AND d.status = 1 AND d.sincronizado = 1)
     ORDER BY u.rowid LIMIT 3`,
  )
).map((f) => Number(f.rowid));
if (libres.length < 3) throw new Error('Faltan usuarios en el origen');
const [A, B, C] = libres as [number, number, number];
const roles = (await q(dbPhp, `SELECT rowid FROM llx_c_nomina_roles ORDER BY rowid LIMIT 2`)).map(
  (f) => Number(f.rowid),
);
if (roles.length < 2) throw new Error('Faltan roles de nómina en el origen');
const [ROL_B, OTRO_ROL] = roles as [number, number];
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `DELETE FROM llx_integrostime_registro WHERE fk_user IN (?) AND (fecha_hora IS NULL OR fecha_hora >= '2026-02-01')`,
    [libres],
  );
  await q(db, `DELETE FROM llx_integrostime_registro_intento WHERE fk_user IN (?)`, [libres]);
  await q(
    db,
    `DELETE FROM llx_nomina_turnos_asignacion WHERE fk_user IN (?) AND fecha >= '2026-02-01'`,
    [libres],
  );
  await q(
    db,
    `UPDATE llx_nomina_turnos_periodo SET vinculado = 0 WHERE periodo_inicio <= '2026-02-04' AND periodo_fin >= '2026-02-02'`,
  );
  await q(
    db,
    `UPDATE llx_integrostime_tipo_marcacion SET hora = '08:00:00', tolerancia_min = 15,
       tolerancia_operador = '>=', es_salida = 0, tolerancia_marcacion_min = 30 WHERE codigo = 'entrada'`,
  );
  await q(
    db,
    `UPDATE llx_integrostime_tipo_marcacion SET hora = '17:00:00', tolerancia_min = 15,
       tolerancia_operador = '<=', es_salida = 1, tolerancia_marcacion_min = 0 WHERE codigo = 'salida'`,
  );
  await q(db, `DELETE FROM llx_const WHERE name = 'INTEGROSTIME_HIKVISION_MINUTOS_INTERVALO'`);
  await q(
    db,
    `INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('INTEGROSTIME_HIKVISION_MINUTOS_INTERVALO', 1, '5', 'chaine', 0)`,
  );
  for (const [id, rotativo, rol] of [
    [A, 0, null],
    [B, 1, ROL_B],
    [C, 0, null],
  ] as const) {
    const r = (await db.query(
      `UPDATE llx_user_extrafields SET es_rotativo = ?, rol_nomina = ? WHERE fk_object = ?`,
      [rotativo, rol, id],
    )) as unknown as [{ affectedRows: number }];
    if (r[0].affectedRows === 0) {
      await q(
        db,
        `INSERT INTO llx_user_extrafields (fk_object, es_rotativo, rol_nomina) VALUES (?, ?, ?)`,
        [id, rotativo, rol],
      );
    }
  }
  await q(db, `DELETE FROM llx_nomina_turnos_tipo WHERE codigo IN ('ZN', 'ZR')`);
  await q(
    db,
    `INSERT INTO llx_nomina_turnos_tipo (fk_rol, codigo, horas, hora_inicio, hora_fin, aplica_almuerzo,
       aplica_break, es_laborable, descripcion, color, active, entity)
     VALUES (NULL, 'ZN', 8, '22:00:00', '06:00:00', 0, 0, 1, 'Noche prueba', '#334455', 1, 1),
            (?, 'ZR', 8, '06:00:00', '14:00:00', 0, 0, 1, 'Otro rol', '#556677', 1, 1)`,
    [OTRO_ROL],
  );
}
const [zn] = await q(dbErpAdmin, `SELECT rowid FROM llx_nomina_turnos_tipo WHERE codigo = 'ZN'`);
const [zr] = await q(dbErpAdmin, `SELECT rowid FROM llx_nomina_turnos_tipo WHERE codigo = 'ZR'`);
const [znPhp] = await q(dbPhp, `SELECT rowid FROM llx_nomina_turnos_tipo WHERE codigo = 'ZN'`);
if (Number(zn?.rowid) !== Number(znPhp?.rowid)) throw new Error('Los conceptos no coinciden');
const ZN = Number(zn?.rowid);
const ZR = Number(zr?.rowid);

const actor = (id: number) => ({ id, login: `u${id}`, nombre: `u${id}`, admin: false, entity: 1 });
const respuesta = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return { ok: true };
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (r?.error) return { error: r.error };
    throw e;
  }
};

/** Una marcación a esa hora en los dos sistemas. */
const marcar = async (
  nombre: string,
  usuario: number,
  fechaHora: string | null,
  tipo: number,
  extra: { observaciones?: string; turno?: number; comentario?: string } = {},
  esperada?: string,
) => {
  const p = php({
    metodo: 'marcar',
    usuario,
    tipo,
    fecha_hora: fechaHora,
    observaciones: extra.observaciones ?? '',
    turno: extra.turno ?? 0,
    comentario_turno: extra.comentario ?? '',
  });
  instante = fechaHora;
  const e = await respuesta(() =>
    servicio.marcar(
      actor(usuario),
      {
        tipo,
        observaciones: extra.observaciones ?? '',
        turno: extra.turno ?? 0,
        comentarioTurno: extra.comentario ?? '',
      },
      '127.0.0.1',
    ),
  );
  comparar(nombre, p, e, esperada);
};

/** Siguiente tipo, horas esperadas y horas del día según el estado de erp-node a esa hora. */
const estadoDelDia = async (nombre: string, usuario: number, fecha: string, hora: string) => {
  instante = `${fecha} ${hora}`;
  const e = await servicio.estado(actor(usuario), true);
  const siguientePhp = php({ metodo: 'siguiente', usuario, fecha }).siguiente;
  comparar(`${nombre}: siguiente tipo`, siguientePhp, e.reservada?.tipo ?? e.siguiente?.id ?? 0);
  const esperadaPhp = php({ metodo: 'esperada', usuario, fecha });
  comparar(
    `${nombre}: horas pactadas de la línea de tiempo`,
    Object.fromEntries(e.linea.map((l) => [String(l.tipo), esperadaPhp[String(l.tipo)] ?? null])),
    Object.fromEntries(e.linea.map((l) => [String(l.tipo), l.horaEsperada])),
  );
  const h = php({ metodo: 'horas', usuario, fecha }) as {
    minutos_trabajados: number;
    minutos_almuerzo: number;
    horas_netas: number;
  };
  comparar(
    `${nombre}: horas del día`,
    [h.minutos_trabajados, h.minutos_almuerzo, h.horas_netas],
    [e.hoy.minutosBrutos, e.hoy.minutosAlmuerzo, e.hoy.horasNetas],
  );
  return e;
};

console.log(`Empleados: horario fijo ${A}, rotativo ${B}, excepción ${C}`);

console.log('\nHorario fijo (entrada 08:00 con ventana de 30 min; salida 17:00 "<=")');
await marcar('Entrada muy temprano', A, '2026-02-02 07:00:00', 1);
await marcar('Salida sin entrada', A, '2026-02-02 07:40:00', 4);
await marcar('Almuerzo sin jornada abierta', A, '2026-02-02 07:40:00', 2);
await marcar('Entrada a tiempo', A, '2026-02-02 07:45:00', 1, { observaciones: 'Llegué en bus' });
await marcar('Salida por el anti-rebote', A, '2026-02-02 07:47:00', 4);
await marcar('Retorno sin salida a almuerzo', A, '2026-02-02 12:00:00', 3);
await marcar('Salida a almuerzo', A, '2026-02-02 12:00:00', 2);
await marcar('Segundo almuerzo en curso', A, '2026-02-02 12:01:00', 2);
await marcar('Retorno de almuerzo', A, '2026-02-02 13:00:00', 3);
await marcar('Salida temprano (alerta)', A, '2026-02-02 16:30:00', 4);
await marcar('Segunda entrada el mismo día (llegada tarde)', A, '2026-02-02 16:40:00', 1);
await marcar('Sin tipo: se detecta la salida', A, '2026-02-02 22:00:00', 0);
await estadoDelDia('Horario fijo al final del día', A, '2026-02-02', '23:00:00');

console.log('\nRotativo (turno de noche que cruza la medianoche)');
await marcar('Entrada sin elegir turno', B, '2026-02-03 21:50:00', 1);
await marcar('Entrada con turno de otro rol', B, '2026-02-03 21:50:00', 1, { turno: ZR });
await marcar('Entrada eligiendo el turno de noche', B, '2026-02-03 21:50:00', 1, {
  turno: ZN,
  comentario: 'Cubro a Juan',
});
await estadoDelDia('Rotativo en su turno', B, '2026-02-03', '23:30:00');
await marcar('Salida al día siguiente (turno de ayer)', B, '2026-02-04 06:20:00', 4);
await marcar('Nueva entrada sin turno planificado ese día', B, '2026-02-04 06:40:00', 1);

console.log('\n"¿Emergencia?" (excepción) completada por la siguiente marcación');
await marcar('Entrada del día', C, '2026-02-02 08:00:00', 1);
instante = null;
comparar(
  'Reservar la salida',
  php({ metodo: 'excepcion', usuario: C, tipo: 4, motivo: 'Cita médica' }),
  await respuesta(() => servicio.excepcion(actor(C), { tipo: 4, motivo: 'Cita médica' })),
);
comparar(
  'Reservar otra con una en espera',
  php({ metodo: 'excepcion', usuario: C, tipo: 2, motivo: 'Otra' }),
  await respuesta(() => servicio.excepcion(actor(C), { tipo: 2, motivo: 'Otra' })),
);
// Con la hora real: el PHP en hora de Colombia para comparar las reglas; la diferencia de zona
// horaria (en producción guarda la hora UTC) se muestra aparte.
const utc = php({ metodo: 'horaActual' });
comparar(
  'Hora con la que se completa la reservada',
  utc.hora,
  formatearFechaHora(new Date()).slice(0, 13),
  'el ERP actual guarda la hora UTC del servidor (5 horas adelante); erp-node la local',
);
const reservadaPhp = php(
  {
    metodo: 'marcar',
    usuario: C,
    tipo: 4,
    fecha_hora: null,
    observaciones: 'Desde la web',
  },
  'America/Bogota',
);
instante = null;
comparar(
  'La siguiente marcación completa la reservada',
  reservadaPhp,
  await respuesta(() =>
    servicio.marcar(actor(C), { tipo: 4, observaciones: 'Desde la web' }, '127.0.0.1'),
  ),
);

// ── Filas guardadas.
console.log('\nFilas guardadas');
const registros = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT r.fk_user, r.tipo, r.fecha_hora, r.observaciones, r.alerta, r.motivo_alerta,
              r.sin_restriccion, r.motivo_excepcion, r.status, r.ip, r.date_creation, r.fk_user_creat,
              r.origen
       FROM llx_integrostime_registro r WHERE r.fk_user IN (?)
       ORDER BY r.fk_user, r.rowid`,
      [libres],
    )
  ).map((f) => ({
    ...f,
    // La reservada se completó con la hora real de cada sistema.
    fecha_hora: f.fk_user === C && Number(f.tipo) === 4 ? f.fecha_hora !== null : f.fecha_hora,
    date_creation: f.fk_user === C && Number(f.tipo) === 4 ? null : f.date_creation,
    origen: undefined,
  }));
comparar('Marcaciones (sin el origen)', await registros(dbPhp), await registros(dbErpAdmin));
const origenes = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT DISTINCT origen FROM llx_integrostime_registro WHERE fk_user IN (?) AND fecha_hora IS NOT NULL`,
      [libres],
    )
  ).map((f) => f.origen);
comparar(
  'Origen de las marcaciones',
  await origenes(dbPhp),
  await origenes(dbErpAdmin),
  "erp-node guarda 'web' para distinguirlas de la app ('app') y del lector",
);
const intentos = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT fk_user, tipo, fecha_hora, exitoso, motivo_rechazo, fk_registro IS NOT NULL AS con_registro, ip
       FROM llx_integrostime_registro_intento WHERE fk_user IN (?) ORDER BY fk_user, rowid`,
      [libres],
    )
  ).map((f) => ({
    ...f,
    fecha_hora: f.fk_user === C && f.exitoso === 1 && Number(f.tipo) === 4 ? null : f.fecha_hora,
  }));
comparar('Intentos (auditoría)', await intentos(dbPhp), await intentos(dbErpAdmin));
const asignaciones = async (db: Pool) =>
  q(
    db,
    `SELECT a.fk_user, a.fecha, t.codigo, a.fk_integrostime_registro IS NOT NULL AS con_registro,
            a.fk_user_creat, a.active, l.accion, l.codigo_anterior, l.codigo_nuevo, l.fk_user_accion
     FROM llx_nomina_turnos_asignacion a
     JOIN llx_nomina_turnos_tipo t ON t.rowid = a.fk_turno_tipo
     LEFT JOIN llx_nomina_turnos_asignacion_log l ON l.fk_turnos_asignacion = a.rowid
     WHERE a.fk_user IN (?) AND a.fecha >= '2026-02-01' ORDER BY a.rowid`,
    [libres],
  );
comparar(
  'Turno elegido por el rotativo y su log',
  await asignaciones(dbPhp),
  await asignaciones(dbErpAdmin),
);

// Solo erp-node: quien marca por el lector no marca en la web (lo valida la API del PHP).
await q(
  dbErpAdmin,
  `INSERT INTO llx_integrostime_dispositivo_empleado (fk_user, employee_no, sincronizado, status, date_creation, fk_user_creat)
   VALUES (?, 'PRUEBA-JORNADA', 1, 1, NOW(), 1)`,
  [A],
);
instante = '2026-02-05 08:00:00';
const lector = await respuesta(() => servicio.marcar(actor(A), { tipo: 1 }, '127.0.0.1'));
console.log(
  lector.error === 'Tu marcación se registra por lector de asistencia, no manualmente.'
    ? '  = Quien marca por el lector no marca en la web (solo erp-node)'
    : `  ✗ Lector: ${JSON.stringify(lector)}`,
);

console.log(
  `\n${iguales + diferencias + esperadas} comparaciones: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`,
);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
