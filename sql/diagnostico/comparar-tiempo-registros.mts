/**
 * Comparador de "Registros" de Control de tiempo: el AJAX real
 * custom/integrostime/registros_list_ajax.php y las tarjetas de registros_list.php
 * (php/tiempo-copia.php, una petición por proceso) contra erp-node (RegistrosTiempoService), cada
 * uno en su COPIA y erp-node con los permisos de producción más sql/2026-12-10_tiempo-registros.sql.
 * Siembra marcaciones, intentos, turnos y jornadas iguales en las dos copias y compara las cuatro
 * vistas, los filtros, las tarjetas y eliminar.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tiempo-registros.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { RegistrosTiempoRepositorio } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.repositorio.js');
const { RegistrosTiempoService, periodoTiempo } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tiempo_php';
const COPIA_ERP = 'mercaboy_prueba_tiempo_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tiempo-${process.pid}.sql`);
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
const conScript = env.SIN_SCRIPT ? [] : ['sql/2026-12-10_tiempo-registros.sql'];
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

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const servicio = new RegistrosTiempoService(new RegistrosTiempoRepositorio(dbErp));

const php = (get: Record<string, unknown>, post: Record<string, unknown> = {}, pagina?: string) => {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=UTC', '-d', 'error_reporting=0', 'sql/diagnostico/php/tiempo-copia.php'],
    {
      env: { ...env, COPIA: COPIA_PHP, PETICION: JSON.stringify({ pagina, get, post }) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as {
    ok?: boolean;
    data?: Filas;
    stats?: number[];
  };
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
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  }
};

// ── Siembra (igual en las dos copias) en febrero de 2026.
const activos = (
  await q(dbPhp, `SELECT rowid FROM llx_user WHERE statut = 1 AND rowid > 1 ORDER BY rowid LIMIT 3`)
).map((f) => Number(f.rowid));
const [inactivo] = (await q(dbPhp, `SELECT rowid FROM llx_user WHERE statut = 0 LIMIT 1`)).map(
  (f) => Number(f.rowid),
);
if (activos.length < 3 || !inactivo) throw new Error('Faltan usuarios en el origen');
const [a, b, c] = activos as [number, number, number];
for (const db of [dbPhp, dbErpAdmin]) {
  await db.query(`DELETE FROM llx_integrostime_registro`);
  await db.query(`DELETE FROM llx_integrostime_registro_intento`);
  for (const [u, rot] of [
    [a, 0],
    [b, 1],
    [c, null],
    [inactivo, 0],
  ] as const) {
    const [hay] = await q(db, `SELECT rowid FROM llx_user_extrafields WHERE fk_object = ?`, [u]);
    if (hay)
      await db.query(`UPDATE llx_user_extrafields SET es_rotativo = ? WHERE fk_object = ?`, [
        rot,
        u,
      ]);
    else
      await db.query(`INSERT INTO llx_user_extrafields (fk_object, es_rotativo) VALUES (?, ?)`, [
        u,
        rot,
      ]);
  }
  const marca = (
    u: number,
    tipo: number,
    f: string,
    alerta = 0,
    status = 1,
    motivo: string | null = null,
  ) =>
    db.query(
      `INSERT INTO llx_integrostime_registro (fk_user, tipo, fecha_hora, ip, observaciones, alerta,
         motivo_alerta, origen, status, date_creation, fk_user_creat)
       VALUES (?, ?, ?, '10.0.0.1', 'obs', ?, ?, 'app', ?, NOW(), ?)`,
      [u, tipo, f, alerta, motivo, status, u],
    );
  // a: dos días completos con almuerzo, uno con salida doble, uno sin salida.
  await marca(a, 1, '2026-02-02 07:58:00');
  await marca(a, 2, '2026-02-02 12:01:00');
  await marca(a, 3, '2026-02-02 13:05:00');
  await marca(a, 4, '2026-02-02 17:30:00', 1, 1, 'Salida tarde');
  await marca(a, 1, '2026-02-03 08:20:00', 1, 1, 'Llegada tarde');
  await marca(a, 4, '2026-02-03 12:00:00');
  await marca(a, 4, '2026-02-03 16:00:00');
  await marca(a, 1, '2026-02-04 08:00:00');
  await marca(a, 5, '2026-02-04 10:00:00');
  await marca(a, 1, '2026-02-05 08:00:00', 0, 0); // anulada
  // b (rotativo): turno de noche que cruza la medianoche.
  await marca(b, 1, '2026-02-02 22:00:00');
  await marca(b, 4, '2026-02-03 06:00:00');
  await marca(b, 1, '2026-02-03 22:00:00');
  await marca(b, 4, '2026-02-04 06:05:00');
  // c: un día completo; inactivo: un día completo.
  await marca(c, 1, '2026-02-10 09:00:00');
  await marca(c, 4, '2026-02-10 18:00:00');
  await marca(inactivo, 1, '2026-02-11 08:00:00');
  await marca(inactivo, 4, '2026-02-11 16:00:00');
  // Fuera del período y reservada por "¿Emergencia?" (fecha_hora NULL).
  await marca(a, 1, '2026-03-01 08:00:00');
  await db.query(
    `INSERT INTO llx_integrostime_registro (fk_user, tipo, fecha_hora, alerta, origen, sin_restriccion,
       motivo_excepcion, status, date_creation, fk_user_creat)
     VALUES (?, 4, NULL, 0, 'app', 1, 'Se fue la luz', 1, NOW(), ?)`,
    [c, c],
  );
  for (const [u, tipo, f, ok, motivo] of [
    [a, 1, '2026-02-02 07:58:00', 1, null],
    [a, 4, '2026-02-02 07:59:00', 0, 'Secuencia inválida'],
    [b, null, '2026-02-03 06:00:00', 0, 'No se pudo detectar el tipo'],
    [c, 1, '2026-02-10 09:00:00', 1, null],
  ] as const) {
    await db.query(
      `INSERT INTO llx_integrostime_registro_intento (fk_user, tipo, fecha_hora, exitoso, motivo_rechazo,
         origen, ip, date_creation) VALUES (?, ?, ?, ?, ?, 'app', '10.0.0.2', NOW())`,
      [u, tipo, f, ok, motivo],
    );
  }
  // Turno de b y jornada de a (2 franjas por 5 días = 45 h/semana).
  const [tt] = await q(db, `SELECT rowid FROM llx_nomina_turnos_tipo ORDER BY rowid LIMIT 1`);
  if (tt) {
    await db.query(
      `INSERT INTO llx_nomina_turnos_asignacion (fk_user, fecha, fk_turno_tipo, active, entity, fk_user_creat)
       VALUES (?, '2026-02-02', ?, 1, 1, 1)`,
      [b, tt.rowid],
    );
  }
  await db.query(`DELETE FROM llx_nomina_jornada WHERE fk_user IN (?, ?)`, [a, c]);
  await db.query(`INSERT INTO llx_nomina_jornada (fk_user, active) VALUES (?, 1)`, [a]);
  const [j] = await q(db, `SELECT rowid FROM llx_nomina_jornada WHERE fk_user = ?`, [a]);
  for (let dia = 1; dia <= 5; dia++) {
    await db.query(
      `INSERT INTO llx_nomina_jornada_segmento (fk_jornada, day_of_week, time_start, time_end)
       VALUES (?, ?, '07:00:00', '12:00:00'), (?, ?, '13:00:00', '17:00:00')`,
      [j!.rowid, dia, j!.rowid, dia],
    );
  }
}

const P = { fecha_inicio: '2026-02-01', fecha_fin: '2026-02-28' };
const periodo = (extra: Record<string, string> = {}) =>
  periodoTiempo({ desde: P.fecha_inicio, hasta: P.fecha_fin, ...extra });
const login = new Map(
  (await q(dbPhp, `SELECT rowid, login FROM llx_user`)).map((f) => [
    Number(f.rowid),
    String(f.login),
  ]),
);

console.log('Marcaciones');
const tipos = Object.fromEntries(
  (await q(dbPhp, `SELECT rowid, descripcion FROM llx_integrostime_tipo_marcacion`)).map((f) => [
    Number(f.rowid),
    String(f.descripcion),
  ]),
);
const marcErp = async (extra: Record<string, string> = {}, filtros: unknown[] = []) =>
  (await servicio.registros(periodo(extra), 1, { desde: 0, cantidad: 500, filtros })).filas.map(
    (f) => [
      f.id,
      tipos[f.tipo] ?? f.tipo,
      f.fechaHora,
      f.alerta ? 1 : 0,
      f.turnoCodigo ? `${f.turnoCodigo} - ${f.turnoDescripcion}` : '-',
    ],
  );
const marcPhp = (extra: Record<string, unknown> = {}) =>
  (php({ action: 'registros', ...P, ...extra }).data ?? []).map((f) => [
    Number(f.rowid),
    f.tipo_label,
    f.fecha_hora,
    Number(f.alerta),
    f.turno_label,
  ]);
comparar('todas', marcPhp(), await marcErp());
comparar('un empleado', marcPhp({ fk_user: a }), await marcErp({ empleado: String(a) }));
comparar(
  'solo alertas',
  marcPhp({ solo_alertas: 1 }),
  await marcErp({}, [{ campo: 'alerta', operador: 'igual', valores: ['Sí'] }]),
);
comparar('rotativos', marcPhp({ es_rotativo: '1' }), await marcErp({ rotativo: '1' }));
comparar('no rotativos', marcPhp({ es_rotativo: '0' }), await marcErp({ rotativo: '0' }));

console.log('Intentos');
const intErp = async (extra: Record<string, string> = {}) =>
  (await servicio.intentos(periodo(extra), 1, { desde: 0, cantidad: 500 })).filas.map((f) => [
    f.id,
    f.tipo ? tipos[f.tipo] : '-',
    f.exitoso ? 1 : 0,
    f.motivoRechazo,
    f.idRegistro,
  ]);
const intPhp = (extra: Record<string, unknown> = {}) =>
  (php({ action: 'intentos', ...P, ...extra }).data ?? []).map((f) => [
    Number(f.rowid),
    f.tipo_label,
    Number(f.exitoso),
    f.motivo_rechazo,
    f.fk_registro === null ? null : Number(f.fk_registro),
  ]);
comparar('todos', intPhp(), await intErp());
comparar('un empleado', intPhp({ fk_user: b }), await intErp({ empleado: String(b) }));
comparar('rotativos', intPhp({ es_rotativo: '1' }), await intErp({ rotativo: '1' }));

console.log('Por día (vista semanal)');
const clave = (l: unknown, fecha: unknown) => `${String(l)} ${String(fecha)}`;
const diaPhp = new Map(
  (php({ action: 'resumen_semanal', ...P }).data ?? []).map((f) => [
    clave(f.login, f.fecha),
    [
      f.entrada,
      f.salida_almuerzo,
      f.retorno_almuerzo,
      f.salida,
      Number(f.min_almuerzo),
      Number(f.horas_netas),
      Number(f.completo),
    ],
  ]),
);
const diaErp = new Map(
  (await servicio.porDia(periodo(), 1)).map((f) => [
    clave(f.login, f.fecha),
    [
      f.entrada,
      f.salidaAlmuerzo,
      f.retornoAlmuerzo,
      f.salida,
      f.minutosAlmuerzo,
      f.horasNetas,
      f.completo ? 1 : 0,
    ],
  ]),
);
for (const k of new Set([...diaPhp.keys(), ...diaErp.keys()])) {
  const esperada = k.startsWith(`${login.get(inactivo)} `)
    ? 'el ERP actual omite a los usuarios desactivados aunque tengan marcas en el período'
    : k.startsWith(`${login.get(b)} `)
      ? 'turno de noche: la salida de la madrugada es anterior a la entrada de la noche; el PHP da horas negativas, erp-node deja el día sin horas'
      : undefined;
  comparar(`día ${k}`, diaPhp.get(k) ?? null, diaErp.get(k) ?? null, esperada);
}
comparar(
  'por día, un empleado',
  (php({ action: 'resumen_semanal', ...P, fk_user: a }).data ?? []).map((f) => f.fecha),
  (await servicio.porDia(periodo({ empleado: String(a) }), 1)).map((f) => f.fecha),
);

console.log('Por empleado (vista mensual)');
const mesPhp = new Map(
  (php({ action: 'resumen_mensual', ...P }).data ?? []).map((f) => [
    String(f.login),
    {
      dias: Number(f.dias_count),
      horas: Number(f.total_horas_netas),
      semana: Number(f.h_semana_pactada),
      porc: f.porc,
    },
  ]),
);
const mesErp = new Map(
  (await servicio.porEmpleado(periodo(), 1)).map((f) => [
    f.login,
    { dias: f.dias, horas: f.horasNetas, semana: f.horasSemana, porc: f.porcentaje },
  ]),
);
for (const k of new Set([...mesPhp.keys(), ...mesErp.keys()])) {
  const p = mesPhp.get(k);
  const e = mesErp.get(k);
  const esperada =
    k === login.get(inactivo)
      ? 'el ERP actual omite a los usuarios desactivados'
      : k === login.get(b)
        ? 'turno de noche (horas negativas en el PHP)'
        : undefined;
  comparar(
    `${k}: días, horas y pactadas`,
    p ? [p.dias, p.horas, p.semana] : null,
    e ? [e.dias, e.horas, e.semana] : null,
    esperada,
  );
  if (p && e && p.porc !== null) {
    comparar(
      `${k}: cumplimiento`,
      p.porc,
      e.porc,
      'el PHP calcula las semanas esperadas con las mismas horas trabajadas (≈100 %); erp-node usa las semanas del período',
    );
  }
}

console.log('Tarjetas');
const t = await servicio.tarjetas(periodo());
comparar('tarjetas', php({ ...P }, {}, 'registros_list.php').stats, [
  t.registros,
  t.conAlerta,
  t.empleados,
  t.fallidos,
]);

console.log('Eliminar');
const [objetivo] = await q(
  dbPhp,
  `SELECT rowid FROM llx_integrostime_registro WHERE fk_user = ? AND tipo = 4 AND status = 1 ORDER BY rowid LIMIT 1`,
  [c],
);
const id = Number(objetivo!.rowid);
php({}, { action: 'eliminar', rowid: id });
const error = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return 'aceptada';
  } catch (e) {
    return (e as { getStatus?: () => number }).getStatus?.() ?? String((e as Error).message);
  }
};
comparar('eliminar una marcación', 'aceptada', await error(() => servicio.anular(id)));
const estados = async (db: Pool) =>
  q(db, `SELECT rowid, status FROM llx_integrostime_registro ORDER BY rowid`);
comparar('estado de las marcaciones', await estados(dbPhp), await estados(dbErpAdmin));
comparar(
  'eliminar una que no existe',
  php({}, { action: 'eliminar', rowid: 999999 }).ok ? 'aceptada' : 'rechazada',
  await error(() => servicio.anular(999999)),
  'el PHP responde ok aunque no exista; erp-node responde 404',
);
comparar(
  'eliminar la reservada (sin hora) → 404',
  404,
  await error(async () => {
    const [r] = await q(
      dbErpAdmin,
      `SELECT rowid FROM llx_integrostime_registro WHERE fecha_hora IS NULL`,
    );
    return servicio.anular(Number(r!.rowid));
  }),
);
comparar(
  'período al revés → 400',
  400,
  await error(async () => periodoTiempo({ desde: '2026-02-10', hasta: '2026-02-01' })),
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias === 0 ? 0 : 1);
