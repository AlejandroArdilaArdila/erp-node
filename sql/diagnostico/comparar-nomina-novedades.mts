/**
 * Comparador de novedades de nómina (T7a): custom/nomina (php/nomina-novedades-copia.php:
 * InasistenciasApi y los listados de NominaApi) contra erp-node (NovedadesService), cada uno en su
 * COPIA y erp-node con los permisos de producción.
 *
 * Pasos: fecha de regreso; registrar incapacidades, una licencia que suspende unas vacaciones e
 * inasistencias (y los rechazos por cruce y por nómina liquidada); usuarios, listado y las consultas
 * por empleado y por período; editar; eliminar todo. Tras cada escritura compara la respuesta, las
 * filas de la novedad (sin reloj), los días y el auxilio de las liquidaciones en borrador y las
 * vacaciones.
 *
 * Diferencias ESPERADAS: las de docs/pendientes-equipo.md (novedades) que aparezcan, y los errores
 * como 400/404/409 en vez de un status dentro de un 200.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-novedades.mts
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
const { SoportesNovedadService } =
  await import('../../libs/domain/src/nomina/novedades/soportes-novedad.js');
const { NovedadesRepositorio } =
  await import('../../libs/domain/src/nomina/novedades/novedades.repositorio.js');
const { NovedadesService } =
  await import('../../libs/domain/src/nomina/novedades/novedades.service.js');
const { TurnosRepositorio } =
  await import('../../libs/domain/src/nomina/turnos/turnos.repositorio.js');
const { TurnosService } = await import('../../libs/domain/src/nomina/turnos/turnos.service.js');
const { CalculoTurnosService } =
  await import('../../libs/domain/src/nomina/turnos/calculo-turnos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_novedades_php';
const COPIA_ERP = 'mercaboy_prueba_novedades_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `novedades-${process.pid}.sql`);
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
const servicio = new NovedadesService(
  new NovedadesRepositorio(dbErp, base),
  turnos,
  new SoportesNovedadService({
    dolibarrDocumentsRoot: join(tmpdir(), 'documentos-prueba-novedades-erp'),
  } as never),
  transacciones,
  reloj,
  parametros,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, cuerpo: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-novedades-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, cuerpo }) },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP ${metodo}: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null');
};
/** Un arreglo vacío del PHP es un objeto vacío (json_encode de array()). */
const vacio = (v: unknown) => (Array.isArray(v) && v.length === 0 ? {} : v);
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
// ── Preparación: unas vacaciones del empleado 79 que una licencia va a suspender ──────────────
for (const db of [dbPhp, dbErpPool]) {
  await q(
    db,
    `INSERT INTO llx_vacaciones (fk_user_creat, fk_user, inicia_vacaciones, vuelve_vacaciones, vacaciones_trabajadas)
     VALUES (1, 79, '2026-04-20', '2026-04-27', 0)`,
  );
}

const TABLAS = {
  incapacitar: { tabla: 'llx_incapacidades', reloj: ['tms', 'fechaCreacion'] },
  licencia: { tabla: 'llx_licencias', reloj: ['tms'] },
  inasistencia: { tabla: 'llx_inasistencias', reloj: ['fecha', 'tms'] },
} as const;
type Tipo = keyof typeof TABLAS;
const sinReloj = (filas: Filas, reloj: readonly string[]) =>
  filas.map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !reloj.includes(k))));
const novedades = async (db: Pool, tipo: Tipo) =>
  sinReloj(await q(db, `SELECT * FROM ${TABLAS[tipo].tabla} ORDER BY rowid`), TABLAS[tipo].reloj);
const liquidaciones = (db: Pool) =>
  q(
    db,
    `SELECT rowid, fk_user, dias_trabajados, auxilio_transporte FROM llx_nomina_liquidador
     WHERE fk_user IN (78, 79) ORDER BY rowid`,
  );
const vacaciones = (db: Pool) =>
  q(
    db,
    'SELECT rowid, fk_user, inicia_vacaciones, vuelve_vacaciones FROM llx_vacaciones ORDER BY rowid',
  );
const asignaciones = (db: Pool) =>
  q(
    db,
    `SELECT fk_user, fecha, fk_incapacidad, fk_licencia, fk_inasistencia, fk_vacacion
     FROM llx_nomina_turnos_asignacion ORDER BY fk_user, fecha`,
  );
const ultimoId = async (db: Pool, tipo: Tipo) =>
  Number((await q(db, `SELECT MAX(rowid) AS id FROM ${TABLAS[tipo].tabla}`))[0]?.id ?? 0);

const AUX_PHP = 200000;
const AUX_ANIO = 249095;
let inicialPorId = new Map<number, string>();
/** Todo lo que una escritura toca, en las dos copias. */
async function estado(que: string, tipo: Tipo) {
  comparar(
    `${que}: ${TABLAS[tipo].tabla}`,
    await novedades(dbPhp, tipo),
    await novedades(dbErpPool, tipo),
  );
  const lp = await liquidaciones(dbPhp);
  const le = await liquidaciones(dbErpPool);
  const sinAux = (f: Filas) => f.map(({ auxilio_transporte, ...r }) => r);
  comparar(`${que}: días de las liquidaciones en borrador`, sinAux(lp), sinAux(le));
  // El auxilio que mueve la novedad: el PHP con 200.000 (c_salario_minimo_legal_vigente vacía),
  // erp-node con el del año de la liquidación (AUXILIO_TRANSPORTE en el banco)
  let corregidos = 0;
  const aux = lp.map((f, i) => {
    const ini = Number(inicialPorId.get(Number(f.rowid)) ?? 0);
    const cambioPhp = Number(f.auxilio_transporte) - ini;
    if (cambioPhp === 0) return f.auxilio_transporte;
    corregidos++;
    return String(ini + (cambioPhp * AUX_ANIO) / AUX_PHP);
  });
  comparar(
    `${que}: auxilio de las liquidaciones en borrador`,
    aux,
    le.map((f) => f.auxilio_transporte),
    [],
    1,
  );
  if (corregidos) {
    esperada(
      `${que}: auxilio de ${corregidos} liquidación(es) con el del año (${AUX_ANIO}), no ${AUX_PHP}`,
    );
  }
  comparar(`${que}: vacaciones`, await vacaciones(dbPhp), await vacaciones(dbErpPool));
}
/** La respuesta del PHP ({status, message}) contra la de erp-node (sin el id nuevo). */
function respuesta(que: string, a: unknown, b: unknown) {
  const r = b as Record<string, unknown>;
  if (r && 'excepcionErp' in r) {
    const p = a as { status?: number; message?: string };
    if (p?.message === r.error) {
      esperada(
        `${que}: ${r.excepcionErp} con el mismo texto (el PHP: status ${p.status} dentro de un 200)`,
      );
      return;
    }
  }
  comparar(`${que}: respuesta`, a, b, ['id']);
}

async function guardar(que: string, cuerpo: Record<string, unknown>) {
  const tipo = cuerpo.tipo as Tipo;
  const a = php('saveNovedad', cuerpo);
  const b = await erp(() => servicio.guardar(usuario, cuerpo));
  respuesta(que, a, b);
  await estado(que, tipo);
}

const liquidacionesIniciales = JSON.stringify(await liquidaciones(dbErpPool));
inicialPorId = new Map(
  (JSON.parse(liquidacionesIniciales) as Filas).map((f) => [
    Number(f.rowid),
    String(f.auxilio_transporte),
  ]),
);
const vacacionesIniciales = JSON.stringify(await vacaciones(dbErpPool));

console.log('Fecha de regreso');
for (const [dias, excluir] of [
  [3, 1],
  [3, 0],
  [10, 1],
] as const) {
  const c = { usuario_id: 79, fecha_inicio: '2026-04-02', dias, excluir };
  comparar(
    `fecha-regreso ${dias} días excluir=${excluir}`,
    php('fechaRegresoNovedad', c),
    await erp(() => servicio.fechaRegreso(usuario, c)),
  );
}

console.log('Registrar');
const SIN = { soporte: 'Sin archivo', es_remunerado: 0, es_suspendido: 0, concepto: '' };
await guardar('incapacidad común', {
  ...SIN,
  tipo: 'incapacitar',
  usuario_id: 78,
  fecha_inicio: '2026-03-02',
  cantidad_dias: 3,
  fecha_regreso: '2026-03-05',
  origen_id: 1,
  pago_completo: 0,
});
await guardar('incapacidad ARL pagada completa', {
  ...SIN,
  tipo: 'incapacitar',
  usuario_id: 79,
  fecha_inicio: '2026-03-18',
  cantidad_dias: 5,
  fecha_regreso: '2026-03-23',
  origen_id: 2,
  pago_completo: 1,
});
await guardar('licencia no remunerada dentro de unas vacaciones', {
  ...SIN,
  tipo: 'licencia',
  usuario_id: 79,
  fecha_inicio: '2026-04-22',
  cantidad_dias: 2,
  fecha_regreso: '',
  tipo_licencia_id: 100,
});
await guardar('inasistencia suspendida', {
  ...SIN,
  tipo: 'inasistencia',
  usuario_id: 78,
  fecha_inicio: '2026-04-06',
  cantidad_dias: 1,
  fecha_regreso: '',
  es_suspendido: 1,
  concepto: 'Prueba comparador',
});
await guardar('inasistencia remunerada', {
  ...SIN,
  tipo: 'inasistencia',
  usuario_id: 79,
  fecha_inicio: '2026-05-04',
  cantidad_dias: 2,
  fecha_regreso: '',
  es_remunerado: 1,
});
await guardar('cruce con la incapacidad', {
  ...SIN,
  tipo: 'inasistencia',
  usuario_id: 78,
  fecha_inicio: '2026-03-03',
  cantidad_dias: 1,
  fecha_regreso: '',
});
await guardar('en un período ya liquidado', {
  ...SIN,
  tipo: 'inasistencia',
  usuario_id: 78,
  fecha_inicio: '2026-02-10',
  cantidad_dias: 1,
  fecha_regreso: '',
});
comparar('turnos', await asignaciones(dbPhp), await asignaciones(dbErpPool));

// Que "iguales" no sea "ninguno hizo nada": las novedades descuentan días y corren las vacaciones
if (JSON.stringify(await liquidaciones(dbErpPool)) === liquidacionesIniciales) {
  throw new Error('Las novedades no ajustaron ninguna liquidación en borrador');
}
if (JSON.stringify(await vacaciones(dbErpPool)) === vacacionesIniciales) {
  throw new Error('La licencia no corrió las vacaciones');
}
console.log(
  '  liquidaciones tras registrar:',
  JSON.stringify((await liquidaciones(dbErpPool)).filter((f) => f.dias_trabajados !== 15)),
);
console.log('  vacaciones:', JSON.stringify(await vacaciones(dbErpPool)));

console.log('Consultas');
/** El listado del PHP traía además el JSON crudo de los soportes (soportes_json). */
let soportesJson = 0;
const sinSoportesJson = (r: unknown) => {
  const o = r as { rowData?: Array<Record<string, unknown>> };
  return {
    ...o,
    rowData: (o.rowData ?? []).map(({ soportes_json, ...f }) => {
      if (soportes_json !== undefined) soportesJson++;
      return f;
    }),
  };
};
/** Los listados viejos devolvían un objeto con claves 1, 2, …; erp-node, un arreglo. */
let objetos = 0;
const arreglo = (v: unknown) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    objetos++;
    return Object.values(v);
  }
  return v;
};
const viejo = (r: unknown, campo: string) => {
  const o = r as Record<string, unknown>;
  return { ...o, [campo]: arreglo(o[campo]) };
};
const RELOJ = ['tms', 'fechaCreacion', 'fecha'].flatMap((c) =>
  ['existencias', 'incapacidades', 'rowData'].flatMap((l) =>
    Array.from({ length: 20 }, (_, i) => `${l}[${i}].${c}`),
  ),
);
const grilla = { skip: 0, take: 100, where: [], sorted: [] };
const grillaErp = { desde: 0, cantidad: 100 };
comparar(
  'usuarios',
  php('usuarios', grilla),
  await erp(() => servicio.usuarios(usuario, grillaErp)),
  RELOJ,
);
comparar(
  'listado',
  sinSoportesJson(php('listado', grilla)),
  await erp(() => servicio.listado(usuario, grillaErp)),
  RELOJ,
);
comparar(
  'licencias del empleado 79',
  php('licencias', { idUser: 79 }),
  await erp(() => servicio.licencias(usuario, 79, false)),
  RELOJ,
);
comparar(
  'licenses-list 79',
  viejo(php('getLicensesList', { idUser: 79 }), 'existencias'),
  await erp(() => servicio.licencias(usuario, 79, true)),
  RELOJ,
);
comparar(
  'inability-list 78',
  viejo(php('getInabilityList', { idUser: 78 }), 'incapacidades'),
  await erp(() => servicio.incapacidades(usuario, 78)),
  RELOJ,
);
comparar(
  'absenses-list 78',
  viejo(php('getAbsenseList', { idUser: 78 }), 'existencias'),
  await erp(() => servicio.inasistencias(usuario, 78)),
  RELOJ,
);
for (const [ini, fin, iniErp, finErp] of [
  ['01/03/2026', '15/03/2026', '2026-03-01', '2026-03-15'],
  ['01/04/2026', '15/04/2026', '2026-04-01', '2026-04-15'],
  ['01/05/2026', '15/05/2026', '2026-05-01', '2026-05-15'],
  ['16/03/2026', '30/03/2026', '2026-03-16', '2026-03-30'],
  ['16/04/2026', '30/04/2026', '2026-04-16', '2026-04-30'],
]) {
  comparar(
    `absenses-dates ${iniErp}`,
    vacio(php('getAbsensesbetweenDates', { inicioPeriodo: ini, finPeriodo: fin })),
    await erp(() => servicio.ausenciasPeriodo(usuario, iniErp, finErp)),
  );
  comparar(
    `licences-without-salary ${iniErp}`,
    vacio(php('getLicensesWithoutSalary', { inicioPeriodo: ini, finPeriodo: fin, idUser: 0 })),
    await erp(() => servicio.licenciasPeriodo(usuario, iniErp, finErp, 0)),
  );
}

if (soportesJson)
  esperada(`listado: ${soportesJson} filas sin soportes_json (solo soportes, ya leídos)`);
if (objetos) esperada(`${objetos} listados viejos: arreglo en vez de objeto con claves 1, 2, …`);

console.log('Editar');
async function editar(que: string, tipo: Tipo, cuerpo: Record<string, unknown>) {
  const idPhp = await ultimoId(dbPhp, tipo);
  const idErp = await ultimoId(dbErpPool, tipo);
  const a = php('updateNovedad', { ...SIN, ...cuerpo, tipo, id: idPhp });
  const b = await erp(() => servicio.actualizar(usuario, tipo, idErp, { ...SIN, ...cuerpo, tipo }));
  respuesta(que, a, b);
  await estado(que, tipo);
}
await editar('incapacidad de 79 a cuatro días', 'incapacitar', {
  fecha_inicio: '2026-03-18',
  cantidad_dias: 4,
  fecha_regreso: '2026-03-22',
  origen_id: 1,
  pago_completo: 1,
});
await editar('inasistencia de 79 a no remunerada', 'inasistencia', {
  fecha_inicio: '2026-05-05',
  cantidad_dias: 1,
  fecha_regreso: '',
  concepto: 'Editada',
});
comparar('turnos tras editar', await asignaciones(dbPhp), await asignaciones(dbErpPool));

console.log('Eliminar');
for (const tipo of Object.keys(TABLAS) as Tipo[]) {
  for (;;) {
    const idPhp = await ultimoId(dbPhp, tipo);
    const idErp = await ultimoId(dbErpPool, tipo);
    if (!idPhp && !idErp) break;
    const a = php('deleteNovedad', { tipo, id: idPhp });
    const b = await erp(() => servicio.eliminar(usuario, tipo, idErp));
    respuesta(`eliminar ${tipo} ${idErp}`, a, b);
    await estado(`eliminar ${tipo} ${idErp}`, tipo);
    if (!idPhp || !idErp) break;
  }
}
{
  const a = php('deleteNovedad', { tipo: 'licencia', id: 999999 });
  const b = await erp(() => servicio.eliminar(usuario, 'licencia', 999999));
  respuesta('eliminar una que no existe', a, b);
}
comparar(
  'liquidaciones como al principio',
  JSON.parse(liquidacionesIniciales),
  await liquidaciones(dbErpPool),
  [],
  1,
);
comparar('turnos al final', await asignaciones(dbPhp), await asignaciones(dbErpPool));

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
if (redondeos) {
  esperada(
    `${redondeos} auxilios a 1 peso: la columna guarda pesos enteros y cada ajuste redondea (también en el PHP)`,
  );
}
console.log(`\n${comparaciones} comparaciones: ${diferencias} diferencias, ${esperadas} esperadas`);
process.exit(diferencias ? 1 : 0);
