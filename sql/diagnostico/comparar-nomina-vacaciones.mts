/**
 * Comparador de vacaciones (T6a): custom/nomina (php/nomina-vacaciones-copia.php: VacacionesApi)
 * contra erp-node (VacacionesService), cada uno en su COPIA y erp-node con los permisos de
 * producción. Como el banco no tiene vacaciones, primero registra un lote igual en las dos (PHP con
 * lo que manda vacaciones.js: valor = salario / 30 × días) y luego compara las lecturas.
 *
 * Pasos: empleados (listVacaciones), festivos, estadísticas; registrar un lote de tres empleados,
 * uno que se cruza, uno sin días; vacaciones de cada empleado, historial, pendientes de pago,
 * liquidación del anticipo; eliminar una (y una que no existe). Tras cada escritura compara la
 * respuesta y las filas de llx_vacaciones (sin reloj).
 *
 * Diferencias ESPERADAS (docs/pendientes-equipo.md, vacaciones): días trabajados / causados /
 * disponibles en días 360 menos novedades (el PHP, días calendario); los errores como 400/404/409
 * en vez de status 300 dentro de un 200.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-vacaciones.mts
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
const { CalculoTurnosService } =
  await import('../../libs/domain/src/nomina/turnos/calculo-turnos.service.js');
const { TurnosService } = await import('../../libs/domain/src/nomina/turnos/turnos.service.js');
const { SoportesNovedadService } =
  await import('../../libs/domain/src/nomina/novedades/soportes-novedad.js');
const { VacacionesRepositorio } =
  await import('../../libs/domain/src/nomina/vacaciones/vacaciones.repositorio.js');
const { VacacionesService } =
  await import('../../libs/domain/src/nomina/vacaciones/vacaciones.service.js');
const { Reloj, formatearFecha } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_vacac_php';
const COPIA_ERP = 'mercaboy_prueba_vacac_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `vacac-${process.pid}.sql`);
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
const reloj = new Reloj();
const base = new BaseNominaRepositorio(dbErp);
const parametros = new ParametrosNominaService(constantes, base);
const turnosRepo = new TurnosRepositorio(dbErp);
const turnos = new TurnosService(
  turnosRepo,
  new CalculoTurnosService(turnosRepo, base, parametros),
  transacciones,
  reloj,
);
const servicio = new VacacionesService(
  new VacacionesRepositorio(dbErp, base),
  base,
  parametros,
  turnos,
  new SoportesNovedadService({
    dolibarrDocumentsRoot: join(tmpdir(), 'documentos-prueba-vacac-erp'),
  } as never),
  constantes,
  transacciones,
  reloj,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, cuerpo: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-vacaciones-copia.php'], {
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
function comparar(que: string, a: unknown, b: unknown, ignorar: string[] = []) {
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

type Grilla = { rowData: Array<Record<string, unknown>>; count: number };
const porId = (g: unknown, clave: string): Grilla => {
  const x = g as Grilla;
  return {
    count: x.count,
    rowData: [...(x.rowData ?? [])].sort((a, b) => Number(a[clave]) - Number(b[clave])),
  };
};
const TODO = { skip: 0, take: 500 };
const TODO_ERP = { desde: 0, cantidad: 500 };
const DIAS_360 = ['dias_trabajados', 'diasCausados', 'diasCausadosExactos', 'diasDisponibles'];
const sinDias360 = (g: Grilla) => ({
  ...g,
  rowData: g.rowData.map((f) =>
    Object.fromEntries(Object.entries(f).filter(([k]) => !DIAS_360.includes(k))),
  ),
});
const vacaciones = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT fk_user, fk_user_creat, inicia_vacaciones, vuelve_vacaciones, dias_vacaciones,
         dias_anteriores, vacaciones_trabajadas, CAST(valor_vacaciones AS DECIMAL(24,2)) valor,
         fk_egreso FROM llx_vacaciones ORDER BY rowid`,
    )
  ).map((f) => ({ ...f }));

// El banco casi no tiene fechas de ingreso: tres empleados activos del grupo de nómina con ingreso,
// salario y jornada, iguales en las dos copias (uno de semana de 6 días, uno de 5, uno con descanso).
const grupo = await q(
  dbPhp,
  `SELECT u.rowid FROM llx_user u JOIN llx_usergroup_user ugu ON ugu.fk_user = u.rowid
   JOIN llx_usergroup ug ON ug.rowid = ugu.fk_usergroup
   WHERE u.statut = 1 AND ug.nom = 'NOMINA' ORDER BY u.rowid LIMIT 3`,
);
if (grupo.length < 3)
  throw new Error('El banco no tiene tres empleados activos en el grupo NOMINA');
const preparacion: Array<[number, string, string, number, number | null]> = [
  [Number(grupo[0]?.rowid), '2024-03-01', '1800000', 1, null],
  [Number(grupo[1]?.rowid), '2025-02-10', '2500000', 2, null],
  [Number(grupo[2]?.rowid), '2023-07-17', '1423500', 1, 0],
];
for (const db of [dbPhp, dbErpPool]) {
  for (const [id, ingreso, salario, semana, descanso] of preparacion) {
    await q(db, 'UPDATE llx_user SET salary = ? WHERE rowid = ?', [salario, id]);
    await q(db, 'INSERT IGNORE INTO llx_user_extrafields (fk_object) VALUES (?)', [id]);
    await q(
      db,
      `UPDATE llx_user_extrafields SET fechaingreso = ?, semana_habil = ?, dia_descanso = ?, es_rotativo = 0
       WHERE fk_object = ?`,
      [ingreso, semana, descanso, id],
    );
  }
}

console.log('Lecturas antes de registrar');
const empPhp = porId(php('listVacaciones', TODO), 'u_rowid');
const empErp = porId(await erp(() => servicio.empleados(usuario, TODO_ERP)), 'u_rowid');
comparar('empleados (sin los días 360)', sinDias360(empPhp), sinDias360(empErp));
esperada('empleados: días trabajados / causados / disponibles en días 360 menos novedades');
comparar('festivos', php('getHolidays'), await servicio.festivos());
comparar('estadísticas', php('getStats'), await servicio.estadisticas(usuario));

// Tres empleados con salario y jornada; desde el lunes siguiente.
const elegibles = preparacion
  .map(([id]) => empPhp.rowData.find((f) => Number(f.u_rowid) === id))
  .filter((f): f is Record<string, unknown> => !!f);
if (elegibles.length < 3) throw new Error('Los empleados preparados no salen en listVacaciones');
const hoy = formatearFecha(reloj.ahora());
const d = new Date(`${hoy}T12:00:00`);
d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
const lunes = formatearFecha(d);
const [e1, e2, e3] = elegibles as [
  Record<string, unknown>,
  Record<string, unknown>,
  Record<string, unknown>,
];
const fila = (
  e: Record<string, unknown>,
  inicio: string,
  dias: number,
  extra: Record<string, unknown> = {},
) => ({
  fk_user: Number(e.u_rowid),
  inicioVacaciones: inicio,
  dias,
  diasAnteriores: 0,
  vacations_worked: false,
  ...extra,
});
/** Lo que manda vacaciones.js (valor = salario / 30 × días, redondeado; días calendario). */
const filaJs = (
  e: Record<string, unknown>,
  inicio: string,
  dias: number,
  extra: Record<string, unknown> = {},
) => ({
  ...fila(e, inicio, dias, extra),
  calculo_vacaciones: Math.round((Number(e.u_salary) * dias) / 30),
  diasTrabajados: Number(e.dias_trabajados),
});

const guardar = async (que: string, filasErp: unknown[], filasPhp: unknown[]) => {
  const rp = php('setUserVacations', { rows: filasPhp });
  const re = await erp(() => servicio.guardar(usuario, { rows: filasErp }));
  console.log(que);
  const ok = (rp as { status?: number }).status === 200;
  if (ok) comparar('respuesta', rp, re);
  else {
    comparar('mensaje', (rp as { message?: string }).message, (re as { error?: string }).error);
    esperada(
      `${que}: error como ${(re as { excepcionErp?: number }).excepcionErp ?? '?'} en vez de status 300`,
    );
  }
  comparar('llx_vacaciones', await vacaciones(dbPhp), await vacaciones(dbErpPool));
};
await guardar(
  'registrar un lote de tres',
  [
    fila(e1, lunes, 10),
    fila(e2, lunes, 5, { diasAnteriores: 2 }),
    fila(e3, lunes, 15, { vacations_worked: true }),
  ],
  [
    filaJs(e1, lunes, 10),
    filaJs(e2, lunes, 5, { diasAnteriores: 2 }),
    filaJs(e3, lunes, 15, { vacations_worked: true }),
  ],
);
await guardar('una que se cruza con la anterior', [fila(e1, lunes, 3)], [filaJs(e1, lunes, 3)]);
await guardar('sin días', [fila(e2, lunes, 0)], [filaJs(e2, lunes, 0)]);

console.log('Lecturas después de registrar');
const empPhp2 = porId(php('listVacaciones', TODO), 'u_rowid');
const empErp2 = porId(await erp(() => servicio.empleados(usuario, TODO_ERP)), 'u_rowid');
comparar('empleados (sin los días 360)', sinDias360(empPhp2), sinDias360(empErp2));
/** Lo que erp-node corrige en los registros: días 360, hora local en fecha / tms y el soporte. */
const sinCorregidos = (g: Grilla) => ({
  ...g,
  rowData: g.rowData.map((f) =>
    Object.fromEntries(
      Object.entries(f).filter(
        ([k]) => !['dias_trabajados', 'fecha', 'tms', 'support'].includes(k),
      ),
    ),
  ),
});
for (const e of [e1, e2, e3]) {
  const id = Number(e.u_rowid);
  const rp = php('vacacionesUsuario', { id }) as Grilla;
  const re = porId(await erp(() => servicio.deEmpleado(usuario, id)), 'vac_rowid');
  if (!rp?.rowData) {
    esperada(`vacaciones del empleado ${id}: el PHP falla (pide v.support, que mercaboy no tiene)`);
    comparar(`vacaciones del empleado ${id} contra el historial de erp-node`, re.count, 1);
  } else
    comparar(
      `vacaciones del empleado ${id}`,
      sinCorregidos(porId(rp, 'vac_rowid')),
      sinCorregidos(re),
    );
}
comparar(
  'historial (sin días 360, hora ni soporte)',
  sinCorregidos(porId(php('getHistoricoVacaciones', TODO), 'vac_rowid')),
  sinCorregidos(porId(await erp(() => servicio.historial(usuario, TODO_ERP)), 'vac_rowid')),
);
esperada('historial: días trabajados en días 360, fecha / tms en hora local (el PHP, UTC)');
comparar(
  'pendientes de pago',
  porId(php('vacacionesPendientesEgreso', TODO), 'vac_rowid'),
  porId(await erp(() => servicio.pendientesPago(usuario, TODO_ERP)), 'vac_rowid'),
);
comparar('estadísticas', php('getStats'), await servicio.estadisticas(usuario));
const ids = (await q(dbPhp, 'SELECT rowid FROM llx_vacaciones ORDER BY rowid')).map((f) =>
  Number(f.rowid),
);
for (const id of ids) {
  for (const retencion of [0, 50000]) {
    comparar(
      `anticipo de la vacación ${id} (retención ${retencion})`,
      php('liquidarAnticipoVacaciones', { fkVacacion: id, retencion }),
      await erp(() => servicio.liquidarAnticipo(usuario, id, { retencion })),
    );
  }
}

console.log('Eliminar');
for (const id of [ids[1] ?? 0, 999999]) {
  const rp = php('deleteVacation', { id }) as { status?: number; message?: string };
  const re = (await erp(() => servicio.eliminar(usuario, id))) as { error?: string };
  console.log(`  eliminar ${id}`);
  if (rp.status === 200) comparar('respuesta', rp, re);
  else {
    comparar('mensaje', rp.message, re.error);
    esperada(`eliminar ${id}: error como 404/409 en vez de status 300`);
  }
  comparar('llx_vacaciones', await vacaciones(dbPhp), await vacaciones(dbErpPool));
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
console.log(`\n${comparaciones} comparaciones: ${diferencias} diferencias, ${esperadas} esperadas`);
process.exit(diferencias ? 1 : 0);
