/**
 * Comparador de "Estado de horarios" y "Alertas de incumplimiento" de Control de tiempo: las páginas
 * reales custom/integrostime/horarios_list.php y alertas_list.php (php/tiempo-copia.php) contra
 * erp-node (HorariosTiempoService y RegistrosTiempoService con el filtro de alerta), cada uno en su
 * COPIA y erp-node con los permisos de producción. Siembra jornadas, rotativos y marcaciones con
 * alerta iguales en las dos copias.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tiempo-horarios.mts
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
const { HorariosTiempoRepositorio } =
  await import('../../libs/domain/src/control-tiempo/horarios-tiempo.repositorio.js');
const { HorariosTiempoService } =
  await import('../../libs/domain/src/control-tiempo/horarios-tiempo.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tiempoh_php';
const COPIA_ERP = 'mercaboy_prueba_tiempoh_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tiempoh-${process.pid}.sql`);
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

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const repoRegistros = new RegistrosTiempoRepositorio(dbErp);
const registros = new RegistrosTiempoService(repoRegistros);
const horarios = new HorariosTiempoService(new HorariosTiempoRepositorio(dbErp), repoRegistros);

const php = (pagina: string, get: Record<string, unknown> = {}) => {
  const r = spawnSync(
    'php83',
    ['-d', 'date.timezone=UTC', '-d', 'error_reporting=0', 'sql/diagnostico/php/tiempo-copia.php'],
    {
      env: { ...env, COPIA: COPIA_PHP, PETICION: JSON.stringify({ pagina, get }) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return (
    JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as { tabla: string[][] }
  ).tabla;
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

// ── Siembra (igual en las dos copias).
const usuarios = (
  await q(dbPhp, `SELECT rowid FROM llx_user WHERE statut = 1 AND rowid > 1 ORDER BY rowid LIMIT 5`)
).map((f) => Number(f.rowid));
if (usuarios.length < 5) throw new Error('Faltan usuarios en el origen');
const [franjas, rotativo, perfil, inactiva, sinFranjas] = usuarios as [
  number,
  number,
  number,
  number,
  number,
];
for (const db of [dbPhp, dbErpAdmin]) {
  await db.query(`DELETE FROM llx_nomina_jornada_segmento`);
  await db.query(`DELETE FROM llx_nomina_jornada`);
  await db.query(`UPDATE llx_user_extrafields SET es_rotativo = NULL`);
  const [hay] = await q(db, `SELECT rowid FROM llx_user_extrafields WHERE fk_object = ?`, [
    rotativo,
  ]);
  if (hay)
    await db.query(`UPDATE llx_user_extrafields SET es_rotativo = 1 WHERE fk_object = ?`, [
      rotativo,
    ]);
  else
    await db.query(`INSERT INTO llx_user_extrafields (fk_object, es_rotativo) VALUES (?, 1)`, [
      rotativo,
    ]);
  const jornada = async (u: number, activa: number, perfilId: number | null, n: number) => {
    await db.query(
      `INSERT INTO llx_nomina_jornada (fk_user, active, fk_iac_profile) VALUES (?, ?, ?)`,
      [u, activa, perfilId],
    );
    const [j] = await q(db, `SELECT MAX(rowid) id FROM llx_nomina_jornada`);
    for (let d = 1; d <= n; d++) {
      await db.query(
        `INSERT INTO llx_nomina_jornada_segmento (fk_jornada, day_of_week, time_start, time_end)
         VALUES (?, ?, '08:00:00', '17:00:00')`,
        [j!.id, d],
      );
    }
  };
  await jornada(franjas, 1, null, 5);
  await jornada(rotativo, 1, null, 2);
  await jornada(perfil, 1, 7, 0);
  await jornada(inactiva, 0, null, 3);
  await jornada(sinFranjas, 1, null, 0);
  await db.query(`DELETE FROM llx_integrostime_registro`);
  for (const [u, tipo, f, alerta, motivo] of [
    [franjas, 1, '2026-02-02 08:25:00', 1, 'Llegada 25 min tarde'],
    [franjas, 4, '2026-02-02 16:30:00', 1, 'Salida 30 min antes'],
    [rotativo, 1, '2026-02-03 22:00:00', 0, null],
    [perfil, 1, '2026-02-10 09:10:00', 1, 'Llegada 10 min tarde'],
    [perfil, 1, '2026-03-02 09:10:00', 1, 'Fuera del período'],
  ] as const) {
    await db.query(
      `INSERT INTO llx_integrostime_registro (fk_user, tipo, fecha_hora, alerta, motivo_alerta, origen,
         status, date_creation, fk_user_creat) VALUES (?, ?, ?, ?, ?, 'app', 1, NOW(), ?)`,
      [u, tipo, f, alerta, motivo, u],
    );
  }
}

console.log('Estado de horarios');
const nombres = new Map(
  (
    await q(dbPhp, `SELECT rowid, TRIM(CONCAT(firstname, ' ', lastname)) nom, login FROM llx_user`)
  ).map((f) => [Number(f.rowid), `${String(f.nom)} (${String(f.login)})`]),
);
const ETIQUETA = { configurado: 'Configurado', rotativo: 'Rotativo', falta: 'Sin configurar' };
const sinIntegrosac = php('horarios_list.php');
comparar(
  'sin integrosac (mercaboy)',
  sinIntegrosac.length,
  (await horarios.estado(1)).length,
  'el ERP actual une llx_iac_schedule_profile, que no existe sin integrosac: la consulta falla y la lista sale vacía',
);
// Con la tabla de perfiles (como si integrosac estuviera instalado) se compara fila por fila.
for (const db of [dbPhp, dbErpAdmin]) {
  await db.query(
    `CREATE TABLE llx_iac_schedule_profile (rowid INT PRIMARY KEY, label VARCHAR(128))`,
  );
  await db.query(`INSERT INTO llx_iac_schedule_profile VALUES (7, 'Oficina L-V')`);
}
// Sin la columna del botón "Ver ficha".
const conPhp = php('horarios_list.php').map((f) => f.slice(0, 3));
const conErp = (await horarios.estado(1)).map((f) => [
  `${f.nombre} (${f.login})`,
  ETIQUETA[f.estado],
  f.estado === 'rotativo'
    ? 'Rotativo — el horario fijo no aplica, se maneja día a día en el módulo Turnos'
    : f.detalle,
]);
comparar('con integrosac: filas', conPhp, conErp);
for (const u of usuarios) {
  const n = nombres.get(u);
  comparar(
    `con integrosac: ${n}`,
    conPhp.find((f) => f[0] === n) ?? null,
    conErp.find((f) => f[0] === n) ?? null,
  );
}

console.log('Alertas de incumplimiento');
const P = { fecha_inicio: '2026-02-01', fecha_fin: '2026-02-28' };
const tipos = Object.fromEntries(
  (await q(dbPhp, `SELECT rowid, descripcion FROM llx_integrostime_tipo_marcacion`)).map((f) => [
    Number(f.rowid),
    String(f.descripcion),
  ]),
);
const alertasErp = async (empleado?: number) =>
  (
    await registros.registros(
      periodoTiempo({
        desde: P.fecha_inicio,
        hasta: P.fecha_fin,
        ...(empleado ? { empleado: String(empleado) } : {}),
      }),
      1,
      {
        desde: 0,
        cantidad: 500,
        filtros: [{ campo: 'alerta', operador: 'igual', valores: ['Sí'] }],
      },
    )
  ).filas.map((f) => [
    `${f.fechaHora.slice(8, 10)}/${f.fechaHora.slice(5, 7)}/${f.fechaHora.slice(0, 4)} ${f.fechaHora.slice(11, 16)}`,
    `${f.empleado} (${f.login})`,
    tipos[f.tipo],
    f.motivoAlerta,
  ]);
/** El PHP muestra "04:30 PM": a 24 horas, solo para comparar. */
const a24 = (filas: string[][]) =>
  filas.map(([fecha = '', ...resto]) => {
    const m = /^(\S+) (\d{2}):(\d{2}) (AM|PM)$/.exec(fecha);
    if (!m) return [fecha, ...resto];
    const h = (Number(m[2]) % 12) + (m[4] === 'PM' ? 12 : 0);
    return [`${m[1]} ${String(h).padStart(2, '0')}:${m[3]}`, ...resto];
  });
comparar('todas', a24(php('alertas_list.php', P)), await alertasErp());
comparar(
  'un empleado',
  a24(php('alertas_list.php', { ...P, fk_user: franjas })),
  await alertasErp(franjas),
);
comparar(
  'período sin alertas',
  php('alertas_list.php', { fecha_inicio: '2025-01-01', fecha_fin: '2025-01-31' }),
  [],
);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias === 0 ? 0 : 1);
