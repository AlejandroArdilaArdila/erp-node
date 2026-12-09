/**
 * Comparador de primas de servicios (T6b): custom/nomina (php/nomina-primas-copia.php: PrimasApi)
 * contra erp-node (PrimasService), cada uno en su COPIA y erp-node con los permisos de producción.
 * El banco tiene nóminas liquidadas del primer semestre de 2026 pero casi no tiene fechas de ingreso:
 * primero prepara cinco empleados iguales en las dos copias (cuatro laborales y uno de prestación de
 * servicios, que no causa prima).
 *
 * Pasos: primas por registrar (listPrimasUsuarios), estadísticas, medios de pago, anticipos y la
 * liquidación de un anticipo; registrar el semestre (guardar, uno con base manual) y otra vez;
 * pendientes de egreso, historial, anticipos con la prima ya liquidada; eliminar el semestre y otra
 * vez. Tras cada escritura compara la respuesta y las filas de llx_prima (sin reloj).
 *
 * Diferencias ESPERADAS: las de docs/pendientes-equipo.md (primas de servicios) que aparezcan, y
 * los errores como 400/404/409 en vez de un status dentro de un 200.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-primas.mts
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
const { PrimasRepositorio } =
  await import('../../libs/domain/src/nomina/primas/primas.repositorio.js');
const { PrimasService } = await import('../../libs/domain/src/nomina/primas/primas.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_primas_php';
const COPIA_ERP = 'mercaboy_prueba_primas_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `primas-${process.pid}.sql`);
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
const servicio = new PrimasService(
  new PrimasRepositorio(dbErp, base),
  parametros,
  new SoportesNovedadService({
    dolibarrDocumentsRoot: join(tmpdir(), 'documentos-prueba-primas-erp'),
  } as never),
  transacciones,
  reloj,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, cuerpo: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-primas-copia.php'], {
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

type Grilla = { rowData: Array<Record<string, unknown>>; count: number };
const porId = (g: unknown, clave: string): Grilla => {
  const x = g as Grilla;
  return {
    ...x,
    rowData: [...(x?.rowData ?? [])].sort((a, b) => Number(a[clave]) - Number(b[clave])),
  };
};
const ANIO = 2026;
const SEM = 1;
const TODO = { year: ANIO, semestre: SEM, skip: 0, take: 500 };
const TODO_ERP = { year: ANIO, semestre: SEM, desde: 0, cantidad: 500 };
/**
 * erp-node suma a la base el auxilio de transporte vigente del año (249.095) y el PHP promediaba el
 * que pagaron las quincenas (124.547 × 2): unos pesos de diferencia por empleado.
 */
const PESOS = 4;
/** erp-node separa la base en salario promedio (u_salary) y auxilio_transporte; el PHP, todo en u_salary. */
const DESGLOSE = Array.from({ length: 10 }, (_, i) => [
  `rowData[${i}].u_salary`,
  `rowData[${i}].auxilio_transporte`,
]).flat();
const primas = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT fk_user, fk_user_creat, semestre, YEAR(fecha) anio,
         CAST(devengado_acumulado AS DECIMAL(24,2)) acumulado, dias_trabajados,
         CAST(valor_prima AS DECIMAL(24,2)) valor, CAST(base_prima AS DECIMAL(24,2)) base,
         novedades, fk_egreso FROM llx_prima ORDER BY fk_user`,
    )
  ).map((f) => ({ ...f }));

// Cinco empleados activos del grupo NOMINA con nóminas liquidadas del semestre: ingreso, salario y
// contrato iguales en las dos copias (uno entra a mitad de semestre, uno es de prestación de
// servicios).
const grupo = await q(
  dbPhp,
  `SELECT u.rowid FROM llx_user u JOIN llx_usergroup_user ugu ON ugu.fk_user = u.rowid
   JOIN llx_usergroup ug ON ug.rowid = ugu.fk_usergroup
   WHERE u.statut = 1 AND ug.nom = 'NOMINA' AND EXISTS (
     SELECT 1 FROM llx_nomina_liquidador nl WHERE nl.fk_user = u.rowid AND nl.status IN (1, 2)
       AND nl.periodo_inicio >= '${ANIO}-01-01' AND nl.periodo_fin <= '${ANIO}-06-30')
   ORDER BY u.rowid LIMIT 5`,
);
if (grupo.length < 5) throw new Error('El banco no tiene cinco empleados con nóminas del semestre');
const preparacion: Array<[number, string, number]> = [
  [Number(grupo[0]?.rowid), '2024-03-01', 104],
  [Number(grupo[1]?.rowid), '2025-02-10', 103],
  [Number(grupo[2]?.rowid), '2026-03-16', 104],
  [Number(grupo[3]?.rowid), '2023-07-17', 105],
  [Number(grupo[4]?.rowid), '2025-01-02', 106],
];
for (const db of [dbPhp, dbErpPool]) {
  for (const [id, ingreso, contrato] of preparacion) {
    await q(db, 'INSERT IGNORE INTO llx_user_extrafields (fk_object) VALUES (?)', [id]);
    await q(
      db,
      'UPDATE llx_user_extrafields SET fechaingreso = ?, tipo_contrato = ? WHERE fk_object = ?',
      [ingreso, contrato, id],
    );
  }
}
const ids = preparacion.map(([id]) => id);

console.log('Lecturas antes de registrar');
const lista = async () => {
  const p = porId(php('listPrimasUsuarios', TODO), 'u_rowid');
  const e = porId(await erp(() => servicio.pendientesDeRegistrar(usuario, TODO_ERP)), 'u_rowid');
  comparar('primas por registrar (sin el desglose de la base)', p, e, DESGLOSE, PESOS);
  return { p, e };
};
const { p: listaPhp, e: listaErp } = await lista();
comparar('estadísticas', php('getStats'), await servicio.estadisticas(usuario, {}));
const porIdLista = (v: unknown) =>
  [...((v as Array<Record<string, unknown>>) ?? [])].sort((a, b) => Number(a.id) - Number(b.id));
comparar(
  'medios de pago (por id)',
  porIdLista(php('getMetodosPago')),
  porIdLista(await servicio.metodosPago(usuario)),
);
const anticipos = async (que: string) =>
  comparar(
    que,
    porId(php('anticiposPrima', TODO), 'fk_user'),
    porId(await erp(() => servicio.anticipos(usuario, TODO_ERP)), 'fk_user'),
    [],
    PESOS,
  );
await anticipos('anticipos del semestre');
const liquidar = async (que: string) => {
  for (const id of ids) {
    for (const [valor, retencion] of [
      ['', 0],
      [100000, 10000],
    ] as const) {
      const pedido = {
        fkUser: id,
        fecha: `${ANIO}-06-30`,
        anio: ANIO,
        semestre: SEM,
        valor,
        retencion,
      };
      comparar(
        `${que}: anticipo del empleado ${id} (valor ${valor || 'todo'}, retención ${retencion})`,
        php('liquidarAnticipoPrima', pedido),
        await erp(() => servicio.liquidarAnticipo(usuario, pedido)),
        [],
        PESOS,
      );
    }
  }
};
await liquidar('antes de registrar');

console.log('Registrar el semestre');
// Lo que manda primas.js: prima = base × días / 360 con la base de la grilla (o la digitada)
const filasPhp = listaPhp.rowData.map((r, i) => {
  const b = Number(r.base_calculo) + (i === 0 ? 100000 : 0);
  const dias = Number(r.dias_trabajados);
  return {
    idUser: r.u_rowid,
    base: b,
    workedDays: dias,
    prima: Math.round((b * dias) / 360),
    accrued: b,
    annotation: r.u_novedades ?? '',
  };
});
const filasErp = listaErp.rowData.map((r, i) => ({
  idUser: r.u_rowid,
  base: Number(r.base_calculo) + (i === 0 ? 100000 : 0),
  annotation: r.u_novedades ?? '',
}));
console.log(`  ${filasPhp.length} empleados (el primero con base manual)`);
const guardar = async (que: string) => {
  const rp = php('guardar', { year: ANIO, semestre: SEM, aData: filasPhp }) as {
    status?: number;
    message?: string;
  };
  const re = (await erp(() =>
    servicio.registrar(usuario, { year: ANIO, semestre: SEM, aData: filasErp }),
  )) as { status?: number; message?: string; error?: string; registradas?: number };
  console.log(que);
  if (rp.status === 200) comparar('respuesta', rp, { status: re.status, message: re.message });
  else {
    console.log(`    php: ${rp.message}\n    erp: ${re.error}`);
    esperada(
      `${que}: 409 con todos los empleados que no se pueden registrar (el PHP: status ${rp.status}, el primero)`,
    );
  }
  comparar('llx_prima', await primas(dbPhp), await primas(dbErpPool), [], PESOS);
};
await guardar('  registrar');
await guardar('  registrar otra vez');

console.log('Lecturas después de registrar');
await lista();
comparar(
  'pendientes de egreso',
  porId(php('primasPendientesEgreso', { skip: 0, take: 500 }), 'fk_user'),
  porId(
    await erp(() => servicio.pendientesDeEgreso(usuario, { desde: 0, cantidad: 500 })),
    'fk_user',
  ),
  [],
  PESOS,
);
const sinHora = (g: Grilla) => ({
  ...g,
  rowData: g.rowData.map((s) => ({
    ...s,
    usuarios: [...((s.usuarios as Array<Record<string, unknown>>) ?? [])]
      .sort((a, b) => Number(a.u_rowid) - Number(b.u_rowid))
      .map(({ tms: _t, ...u }) => u),
  })),
});
comparar(
  'historial (sin hora)',
  sinHora(php('Historial', { year: ANIO, skip: 0, take: 500 }) as Grilla),
  sinHora(
    (await erp(() =>
      servicio.historial(usuario, { year: ANIO, desde: 0, cantidad: 500 }),
    )) as Grilla,
  ),
  [],
  PESOS,
);
await anticipos('anticipos con la prima liquidada');
await liquidar('con la prima liquidada');

console.log('Eliminar el semestre');
for (const vez of ['eliminar', 'eliminar otra vez']) {
  const rp = php('eliminar', { year: ANIO, semester: SEM }) as { status?: number; msg?: string };
  const re = (await erp(() => servicio.eliminar(usuario, { year: ANIO, semester: SEM }))) as {
    error?: string;
  };
  console.log(`  ${vez}`);
  if (vez === 'eliminar') {
    comparar('respuesta (sin el número de filas)', rp, {
      ...re,
      msg: (re as { msg?: string }).msg?.replace(/ \(\d+\)$/, ''),
    });
    esperada('eliminar: el mensaje dice cuántas primas borró');
  } else {
    console.log(`    php: status ${rp.status} ${rp.msg}\n    erp: ${re.error}`);
    esperada('eliminar sin primas: 404 (el PHP decía que las había eliminado)');
  }
  comparar('llx_prima', await primas(dbPhp), await primas(dbErpPool));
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
if (redondeos) {
  esperada(
    `${redondeos} montos a ${PESOS} pesos o menos: auxilio de transporte vigente en la base (el PHP, el pagado en las quincenas)`,
  );
}
console.log(`\n${comparaciones} comparaciones: ${diferencias} diferencias, ${esperadas} esperadas`);
process.exit(diferencias ? 1 : 0);
