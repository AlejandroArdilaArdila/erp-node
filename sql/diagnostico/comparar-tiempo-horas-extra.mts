/**
 * Comparador de las horas extra de "Mi jornada" de Control de tiempo: la clase real IntegrosTime
 * (registrarHoraExtra, actualizarHoraExtra, getHorasExtraDia, getSalidasTardiasSinJustificar,
 * justificarSalidaTardia y getProgramacionProximosDias, por php/tiempo-marcar-copia.php) contra
 * erp-node (HorasExtraJornadaService), cada uno en su COPIA y erp-node con los permisos de
 * producción más los scripts de Control de tiempo y sql/2026-12-10_tiempo-horas-extra.sql.
 *
 * Las salidas tardías y la programación dependen de "hoy": se siembran relativas a la fecha real
 * y el PHP corre en hora de Colombia (en producción corre en UTC, ver pendientes-equipo).
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tiempo-horas-extra.mts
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
const { HorasExtraJornadaRepositorio } =
  await import('../../libs/domain/src/control-tiempo/horas-extra-jornada.repositorio.js');
const { HorasExtraJornadaService } =
  await import('../../libs/domain/src/control-tiempo/horas-extra-jornada.service.js');
const { RegistrosTiempoRepositorio } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.repositorio.js');
const { formatearFecha, leerFechaHora } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_hextra_php';
const COPIA_ERP = 'mercaboy_prueba_hextra_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `hextra-${process.pid}.sql`);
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
const previos = ['sql/2026-12-10_tiempo-registros.sql', 'sql/2026-12-10_tiempo-marcar.sql'];
const conScript = env.SIN_SCRIPT ? previos : [...previos, 'sql/2026-12-10_tiempo-horas-extra.sql'];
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
void turnos;
void MiJornadaService;
void RegistrosTiempoRepositorio;
const servicio = new HorasExtraJornadaService(
  new HorasExtraJornadaRepositorio(dbErp),
  new MiJornadaRepositorio(dbErp),
  transacciones,
  reloj as never,
  constantes,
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
      `  ~ ${nombre} (ESPERADA: ${esperada})\n      PHP ${ja.slice(0, 3000)}\n      ERP ${jb.slice(0, 3000)}`,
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
    `SELECT u.rowid FROM llx_user u WHERE u.statut = 1 AND u.rowid > 1 ORDER BY u.rowid LIMIT 3`,
  )
).map((f) => Number(f.rowid));
if (libres.length < 3) throw new Error('Faltan usuarios en el origen');
const [A, B, C] = libres as [number, number, number];
const hoyReal = new Date();
const dia = (n: number) => {
  const d = new Date(hoyReal);
  d.setDate(d.getDate() + n);
  return formatearFecha(d);
};
const motivoTarde = (hora: string, min: number) =>
  `Llegada tarde: ${min} min después de la hora pactada (${hora})`;
const [tipoZ] = await q(
  dbPhp,
  `SELECT rowid FROM llx_nomina_turnos_tipo WHERE active = 1 AND es_laborable = 1 AND fk_rol IS NULL ORDER BY rowid LIMIT 1`,
);
if (!tipoZ) throw new Error('Falta un concepto de turno general en el origen');
const TIPO_TURNO = Number(tipoZ.rowid);
for (const db of [dbPhp, dbErpAdmin]) {
  await q(db, `DELETE FROM llx_integrostime_registro WHERE fk_user IN (?)`, [libres]);
  await q(db, `DELETE FROM llx_integrostime_horas_extra WHERE fk_user IN (?)`, [libres]);
  await q(db, `DELETE FROM llx_nomina_turnos_asignacion WHERE fk_user IN (?)`, [libres]);
  await q(db, `DELETE FROM llx_const WHERE name = 'INTEGROSTIME_HIKVISION_REGISTRAR_HORAS_EXTRA'`);
  const marca = (u: number, tipo: number, fh: string, alerta = 0, motivo: string | null = null) =>
    q(
      db,
      `INSERT INTO llx_integrostime_registro (fk_user, tipo, fecha_hora, alerta, motivo_alerta, status, origen, date_creation, fk_user_creat)
       VALUES (?, ?, ?, ?, ?, 1, 'app', NOW(), ?)`,
      [u, tipo, fh, alerta, motivo, u],
    );
  // A: día completo y otro solo con entrada.
  await marca(A, 1, '2026-02-02 08:00:00');
  await marca(A, 4, '2026-02-02 17:00:00');
  await marca(A, 1, '2026-02-03 08:00:00');
  // C: salidas tardías de los últimos días.
  for (const [d, hora] of [
    [-2, '19:10'],
    [-5, '18:30'],
    [-7, '18:45'],
    [-9, '18:20'],
    [-40, '19:00'],
  ] as const) {
    await marca(C, 1, `${dia(d)} 08:00:00`);
    await marca(C, 4, `${dia(d)} ${hora}:00`, 1, motivoTarde('17:00', 60));
  }
  // Una salida temprano (no es tardía) y otra con alerta de llegada (tipo entrada).
  await marca(
    C,
    4,
    `${dia(-3)} 16:00:00`,
    1,
    'Salió temprano: 60 min antes de la hora pactada (17:00)',
  );
  // Horas manuales de Turnos: el -5 la cubre entera; el -7 hasta las 17:45.
  const asignar = (u: number, fecha: string, ini: string | null, fin: string | null) =>
    q(
      db,
      `INSERT INTO llx_nomina_turnos_asignacion (fk_user, fecha, fk_turno_tipo, horas_manual_inicio, horas_manual_fin, active, entity, fk_user_creat)
       VALUES (?, ?, ?, ?, ?, 1, 1, 1)`,
      [u, fecha, TIPO_TURNO, ini, fin],
    );
  await asignar(C, dia(-5), '08:00:00', '19:00:00');
  await asignar(C, dia(-7), '08:00:00', '17:45:00');
  // -9 ya tiene horas extra.
  await q(
    db,
    `INSERT INTO llx_integrostime_horas_extra (fk_user, fecha, hora_desde, hora_hasta, actividad, estado, status, date_creation, fk_user_creat)
     VALUES (?, ?, '17:00', '18:20', 'Ya registrada', 'pendiente', 1, NOW(), ?)`,
    [C, dia(-9), C],
  );
  // B: turnos de los próximos días.
  await asignar(B, dia(0), null, null);
  await asignar(B, dia(3), null, null);
  await asignar(B, dia(13), null, null);
  await asignar(B, dia(14), null, null);
}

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
const BOG = 'America/Bogota';
const registrar = async (
  nombre: string,
  u: number,
  fecha: string,
  desde: string,
  hasta: string,
  actividad: string,
  esperada?: string,
) => {
  const p = php({ metodo: 'horaExtra', usuario: u, fecha, desde, hasta, actividad }, BOG);
  const e = await respuesta(() => servicio.registrar(actor(u), { fecha, desde, hasta, actividad }));
  comparar(nombre, p, e, esperada);
};

console.log(`Empleados: horario fijo ${A}, rotativo ${B}, salidas tardías ${C}`);
console.log('\nRegistrar horas extra');
await registrar('Sin habilitar', A, '2026-02-02', '18:00', '19:00', 'Inventario');
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('INTEGROSTIME_HIKVISION_REGISTRAR_HORAS_EXTRA', 1, '1', 'chaine', 0)`,
  );
}
await registrar('Hora inválida', A, '2026-02-02', '25:00', '19:00', 'Inventario');
await registrar('Hasta antes de desde', A, '2026-02-02', '19:00', '18:00', 'Inventario');
await registrar('Sin actividad', A, '2026-02-02', '18:00', '19:00', '   ');
await registrar('Día sin salida', A, '2026-02-03', '18:00', '19:00', 'Inventario');
await registrar('Cruza la jornada', A, '2026-02-02', '16:00', '18:00', 'Inventario');
await registrar('Válida', A, '2026-02-02', '17:00', '18:30', 'Conteo de bodega');
await registrar('Otra válida antes de la entrada', A, '2026-02-02', '06:00', '07:30', 'Recibo');

const delDia = async (u: number, fecha: string) => {
  const p = php({ metodo: 'horasExtraDia', usuario: u, fecha }, BOG);
  instante = `${fecha} 20:00:00`;
  const e = (await servicio.extras(actor(u))).horasExtra.map((h) => ({
    desde: h.desde,
    hasta: h.hasta,
    estado: h.estado,
  }));
  instante = null;
  return [p, e] as const;
};
const [hp, he] = await delDia(A, '2026-02-02');
comparar('Horas extra del día', hp, he);

console.log('\nCambiar una pendiente');
const ids = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT rowid FROM llx_integrostime_horas_extra WHERE fk_user = ? AND fecha = '2026-02-02' ORDER BY hora_desde`,
      [A],
    )
  ).map((f) => Number(f.rowid));
const [idPhp1, idPhp2] = await ids(dbPhp);
const [idErp1, idErp2] = await ids(dbErpAdmin);
const actualizar = async (
  nombre: string,
  idP: number,
  idE: number,
  u: number,
  desde: string,
  hasta: string,
  actividad: string,
  esperada?: string,
) => {
  const p = php(
    { metodo: 'actualizarHoraExtra', id: idP, usuario: u, desde, hasta, actividad },
    BOG,
  );
  const e = await respuesta(() => servicio.actualizar(actor(u), idE, { desde, hasta, actividad }));
  comparar(nombre, p, e, esperada);
};
await actualizar('Cambia el rango', idPhp2!, idErp2!, A, '17:30', '19:00', 'Conteo y cierre');
await actualizar('Cruza la jornada', idPhp2!, idErp2!, A, '16:30', '19:00', 'Conteo');
await actualizar('De otro usuario', idPhp1!, idErp1!, B, '06:00', '07:00', 'Recibo');
for (const [db, id] of [
  [dbPhp, idPhp1],
  [dbErpAdmin, idErp1],
] as const) {
  await q(db, `UPDATE llx_integrostime_horas_extra SET estado = 'aprobado' WHERE rowid = ?`, [id]);
}
await actualizar('Ya aprobada', idPhp1!, idErp1!, A, '06:00', '07:00', 'Recibo');

console.log('\nSalidas tardías sin justificar (últimos 30 días)');
const salidasPhp = (
  php({ metodo: 'salidasTardias', usuario: C }, BOG) as unknown as Array<Record<string, string>>
).map((s) => ({
  fecha: s.fecha,
  horaDesde: s.hora_desde,
  horaHasta: s.hora_hasta,
  motivoAlerta: s.motivo_alerta,
}));
const extrasC = await servicio.extras(actor(C));
comparar('Listado', salidasPhp, extrasC.salidasTardias);
console.log(`      ${JSON.stringify(extrasC.salidasTardias)}`);
const t2 = salidasPhp.find((s) => s.fecha === dia(-2));
comparar(
  'Justificar',
  php(
    {
      metodo: 'justificar',
      usuario: C,
      fecha: dia(-2),
      desde: t2?.horaDesde,
      hasta: t2?.horaHasta,
      actividad: 'Cierre <b>de caja</b>',
    },
    BOG,
  ),
  await respuesta(() =>
    servicio.justificar(actor(C), { fecha: dia(-2), actividad: 'Cierre <b>de caja</b>' }),
  ),
);
const despuesPhp = (php({ metodo: 'salidasTardias', usuario: C }, BOG) as unknown as unknown[])
  .length;
comparar(
  'Quedan después de justificar',
  despuesPhp,
  (await servicio.extras(actor(C))).salidasTardias.length,
);
comparar(
  'Justificar dos veces',
  php(
    {
      metodo: 'justificar',
      usuario: C,
      fecha: dia(-2),
      desde: t2?.horaDesde,
      hasta: t2?.horaHasta,
      actividad: 'Otra vez',
    },
    BOG,
  ),
  await respuesta(() => servicio.justificar(actor(C), { fecha: dia(-2), actividad: 'Otra vez' })),
);

console.log('\nProgramación de turnos (rotativo, 14 días)');
const progPhp = (
  php({ metodo: 'programacion', usuario: B }, BOG) as unknown as Array<Record<string, unknown>>
).map((d) => ({
  fecha: d.fecha,
  esHoy: d.es_hoy,
  tieneTurno: d.tiene_turno,
  codigo: d.codigo,
  descripcion: d.descripcion,
  color: d.color,
  horaInicio: d.hora_inicio,
  horaFin: d.hora_fin,
}));
for (const db of [dbErpAdmin]) {
  const r = (await db.query(`UPDATE llx_user_extrafields SET es_rotativo = 1 WHERE fk_object = ?`, [
    B,
  ])) as unknown as [{ affectedRows: number }];
  if (r[0].affectedRows === 0) {
    await q(db, `INSERT INTO llx_user_extrafields (fk_object, es_rotativo) VALUES (?, 1)`, [B]);
  }
}
comparar('Próximos 14 días', progPhp, (await servicio.extras(actor(B))).programacion);

// ── Filas guardadas.
console.log('\nFilas guardadas');
const filas = async (db: Pool) =>
  q(
    db,
    `SELECT fk_user, fecha, hora_desde, hora_hasta, actividad, estado, status, fk_user_creat
     FROM llx_integrostime_horas_extra WHERE fk_user IN (?) ORDER BY fk_user, fecha, hora_desde, rowid`,
    [libres],
  );
comparar(
  'Solicitudes de horas extra',
  await filas(dbPhp),
  await filas(dbErpAdmin),
  'la actividad que escribe el empleado se guarda escapada: erp-node recibe texto, no el HTML del editor',
);

console.log(
  `\n${iguales + diferencias + esperadas} comparaciones: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`,
);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
