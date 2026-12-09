/**
 * Comparador de cesantías e intereses (T6c): custom/nomina (php/nomina-cesantias-copia.php:
 * CesantiasApi) contra erp-node (CesantiasService), cada uno en su COPIA y erp-node con los
 * permisos de producción. El banco tiene nóminas de 2026 (año que aún no termina) y casi no tiene
 * fechas de ingreso: prepara cinco empleados iguales en las dos copias (uno de prestación de
 * servicios, sin cesantías) y registra 2025 (año cerrado, sin nóminas: base = salario + auxilio).
 *
 * Pasos: por liquidar de 2025 y de 2026; registrar 2025 (guardar) y otra vez; historial y
 * pendientes de egreso; eliminar uno y otra vez; registrar 2026 (erp-node no deja: el año no ha
 * terminado). Tras cada escritura compara la respuesta y las filas de llx_cesantias (sin reloj).
 *
 * Diferencias ESPERADAS: las de docs/pendientes-equipo.md (cesantías) que aparezcan y los errores
 * como 400/404/409 en vez de un status dentro de un 200.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-cesantias.mts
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
const { CesantiasRepositorio } =
  await import('../../libs/domain/src/nomina/cesantias/cesantias.repositorio.js');
const { CesantiasService } =
  await import('../../libs/domain/src/nomina/cesantias/cesantias.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_cesan_php';
const COPIA_ERP = 'mercaboy_prueba_cesan_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `cesan-${process.pid}.sql`);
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
const servicio = new CesantiasService(
  new CesantiasRepositorio(dbErp, base),
  parametros,
  new SoportesNovedadService({
    dolibarrDocumentsRoot: join(tmpdir(), 'documentos-prueba-cesan-erp'),
  } as never),
  transacciones,
  reloj,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, cuerpo: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-cesantias-copia.php'], {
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
/** Pesos de diferencia que se toleran (redondeos), contados como esperados. */
const PESOS = 4;
/**
 * Corrección de erp-node (docs/pendientes-equipo.md, cesantías): sin nóminas en el año el PHP usaba
 * solo el salario como base; erp-node le suma el auxilio de transporte del año. Para comparar las
 * fórmulas se aplica a la fila del PHP: base + auxilio, cesantías = base × días ÷ 360 e intereses =
 * cesantías × días × 12 % ÷ 360.
 */
const AUXILIO = 249095;
const conAuxilio = (
  f: Record<string, unknown>,
  c: { base: string[]; valor: string; intereses: string; dias: string },
) => {
  const base = Number(f[c.base[0] as string]) + AUXILIO;
  const dias = Number(f[c.dias]);
  const valor = Math.round((base * dias) / 360);
  const r: Record<string, unknown> = { ...f };
  for (const k of c.base) r[k] = base;
  r[c.valor] = valor;
  r[c.intereses] = Math.round((valor * dias * 0.12) / 360);
  return r;
};
/** Campos nuevos de erp-node (de dónde sale el cálculo) que el PHP no tenía. */
const NUEVOS = [
  'auxilio',
  'dias360',
  'diasLiquidados',
  'diasNoComputables',
  'fechaInicio',
  'origenBase',
  'proyectado',
  'ces_ref',
  'ces_rowid',
];
const sinNuevos = (g: Grilla): Grilla => ({
  ...g,
  rowData: g.rowData.map((f) =>
    Object.fromEntries(Object.entries(f).filter(([k]) => !NUEVOS.includes(k))),
  ),
});
/** El PHP dejaba notlivefar en null cuando el empleado no tiene el dato; erp-node, 0. */
const vivePhp = (g: Grilla): Grilla => ({
  ...g,
  rowData: g.rowData.map((f) => ('notlivefar' in f ? { ...f, notlivefar: f.notlivefar ?? 0 } : f)),
});
const cesantias = async (db: Pool, corregir = false) =>
  (
    await q(
      db,
      `SELECT fk_user, fk_user_creat, fecha, dias_trabajados,
         CAST(interes_cesantias AS DECIMAL(24,2)) intereses,
         CAST(valor_cesantias AS DECIMAL(24,2)) valor, CAST(base_cesantias AS DECIMAL(24,2)) base
       FROM llx_cesantias ORDER BY fk_user, fecha`,
    )
  ).map((f) =>
    corregir
      ? conAuxilio(
          { ...f },
          { base: ['base'], valor: 'valor', intereses: 'intereses', dias: 'dias_trabajados' },
        )
      : { ...f },
  );

const grupo = await q(
  dbPhp,
  `SELECT u.rowid FROM llx_user u JOIN llx_usergroup_user ugu ON ugu.fk_user = u.rowid
   JOIN llx_usergroup ug ON ug.rowid = ugu.fk_usergroup
   WHERE u.statut = 1 AND ug.nom = 'NOMINA' AND EXISTS (
     SELECT 1 FROM llx_nomina_liquidador nl WHERE nl.fk_user = u.rowid AND nl.status IN (1, 2)
       AND nl.periodo_inicio >= '2026-01-01')
   ORDER BY u.rowid LIMIT 5`,
);
if (grupo.length < 5) throw new Error('El banco no tiene cinco empleados con nóminas de 2026');
const preparacion: Array<[number, string, number]> = [
  [Number(grupo[0]?.rowid), '2024-03-01', 104],
  [Number(grupo[1]?.rowid), '2025-02-10', 103],
  [Number(grupo[2]?.rowid), '2025-08-16', 104],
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

const porLiquidar = async (anio: number) => {
  const p = porId(php('listCesantiasUsuarios', { year: anio, skip: 0, take: 500 }), 'u_rowid');
  const e = porId(
    await erp(() => servicio.porLiquidar(usuario, { year: anio, desde: 0, cantidad: 500 })),
    'u_rowid',
  );
  if (anio === 2025) {
    const corregido = {
      ...p,
      rowData: p.rowData.map((f) =>
        conAuxilio(f, {
          base: ['u_salary', 'base'],
          valor: 'totalCesantias',
          intereses: 'totalCesantiasInteres',
          dias: 'diasTrabajados',
        }),
      ),
    };
    comparar(`por liquidar ${anio} (PHP con auxilio)`, vivePhp(corregido), sinNuevos(e), [], PESOS);
  } else {
    // Año en curso: el PHP cortaba hoy y contaba los días liquidados; erp-node proyecta al 31/12
    const PROYECCION = ['actualYear', 'diasTrabajados', 'totalCesantias', 'totalCesantiasInteres'];
    // Quien entra después del año no causa nada: erp-node no lo lista (el PHP, con 0 días)
    const fin = `${anio}-12-31`;
    const futuros = p.rowData.filter((f) => String(f.ue_fechaingreso) > fin).length;
    if (futuros) esperada(`${anio}: ${futuros} empleado(s) con ingreso posterior al año no salen`);
    const quitar = (g: Grilla): Grilla => ({
      ...g,
      rowData: g.rowData
        .filter((f) => String(f.ue_fechaingreso) <= fin)
        .map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !PROYECCION.includes(k)))),
    });
    comparar(
      `por liquidar ${anio} (sin corte ni días)`,
      quitar(vivePhp(p)),
      quitar(sinNuevos(e)),
      [],
      PESOS,
    );
    esperada(
      `${anio}: corte al 31/12 con días 360 proyectados (el PHP cortaba hoy con los días liquidados)`,
    );
  }
  return p;
};
console.log('Lecturas');
const lista2025 = await porLiquidar(2025);
await porLiquidar(2026);

const guardar = async (que: string, anio: number, filas: Grilla) => {
  // Lo que manda cesantias.js
  const aData = filas.rowData.map((r) => ({
    idUser: r.u_rowid,
    date: r.actualYear,
    base: Number(r.u_salary),
    workedDays: Number(r.diasTrabajados),
    valueLayoff: Number(r.totalCesantias),
    interest: Number(r.totalCesantiasInteres),
  }));
  const rp = php('guardar', { year: anio, aData }) as { status?: number; message?: string };
  const re = (await erp(() =>
    servicio.guardar(usuario, { year: anio, aData: aData.map((r) => ({ idUser: r.idUser })) }),
  )) as { status?: number; message?: string; rows?: number; error?: string };
  console.log(`${que} (${aData.length} empleados)`);
  if (rp.status === 200 && re.status === 200) {
    comparar('respuesta', rp, { status: re.status, message: re.message, rows: re.rows });
  } else {
    console.log(`    php: ${rp.status} ${rp.message}\n    erp: ${re.error ?? re.message}`);
  }
  return { rp, re };
};
console.log('Registrar 2025');
await guardar('  registrar', 2025, lista2025);
comparar(
  'llx_cesantias (PHP con auxilio)',
  await cesantias(dbPhp, true),
  await cesantias(dbErpPool),
  [],
  PESOS,
);
await guardar('  registrar otra vez', 2025, lista2025);
esperada('registrar otra vez: 409 en vez de status 500');
comparar(
  'llx_cesantias (PHP con auxilio)',
  await cesantias(dbPhp, true),
  await cesantias(dbErpPool),
  [],
  PESOS,
);

console.log('Lecturas después de registrar');
await porLiquidar(2025);
const historialPhp = porId(php('Historial', { year: 2025, skip: 0, take: 500 }), 'u_rowid');
comparar(
  'historial 2025 (PHP con auxilio)',
  {
    ...historialPhp,
    rowData: historialPhp.rowData.map((f) =>
      conAuxilio(f, {
        base: ['u_salary'],
        valor: 'c_valor_cesantias',
        intereses: 'c_interes_cesantias',
        dias: 'diasTrabajados',
      }),
    ),
  } as Grilla,
  sinNuevos(
    porId(
      await erp(() => servicio.historial(usuario, { year: 2025, desde: 0, cantidad: 500 })),
      'u_rowid',
    ),
  ),
  [],
  PESOS,
);
const pendPhp = porId(php('cesantiasPendientesEgreso', { skip: 0, take: 500 }), 'fk_user');
comparar(
  'pendientes de egreso (PHP con auxilio, fecha sin hora)',
  {
    ...pendPhp,
    rowData: pendPhp.rowData.map((f) =>
      conAuxilio(
        { ...f, fecha_corte: String(f.fecha_corte ?? '').slice(0, 10) },
        {
          base: ['base_cesantias'],
          valor: 'valor_cesantias',
          intereses: 'interes_cesantias',
          dias: 'dias_trabajados',
        },
      ),
    ),
  },
  porId(
    await erp(() => servicio.pendientesEgreso(usuario, { desde: 0, cantidad: 500 })),
    'fk_user',
  ),
  [],
  PESOS,
);
esperada('2025 sin nóminas: la base lleva el auxilio de transporte (el PHP, solo el salario)');

console.log('Eliminar');
const uno = Number(lista2025.rowData[0]?.u_rowid ?? 0);
for (const vez of ['eliminar', 'eliminar otra vez']) {
  const rp = php('eliminar', { fk_user: uno, year: 2025 }) as { status?: number; msg?: string };
  const re = (await erp(() => servicio.eliminar(usuario, uno, 2025))) as {
    status?: number;
    msg?: string;
    error?: string;
  };
  console.log(`  ${vez} (${uno})`);
  if (rp.status === 1 && re.status === 1) comparar('respuesta', rp, re);
  else {
    console.log(`    php: ${rp.status} ${rp.msg}\n    erp: ${re.error ?? re.msg}`);
    if (vez === 'eliminar') comparar('eliminar', rp.status, re.status);
    else esperada('eliminar sin cesantías: 404 en vez de status 0 o 1');
  }
  comparar(
    'llx_cesantias (PHP con auxilio)',
    await cesantias(dbPhp, true),
    await cesantias(dbErpPool),
    [],
    PESOS,
  );
}

console.log('Registrar 2026 (el año no ha terminado)');
const lista2026 = porId(
  php('listCesantiasUsuarios', { year: 2026, skip: 0, take: 500 }),
  'u_rowid',
);
const r26 = await guardar('  registrar', 2026, lista2026);
if ((r26.re as { excepcionErp?: number }).excepcionErp === 409) {
  esperada(
    'registrar 2026: erp-node no registra un año que no ha terminado (el PHP sí, con la proyección)',
  );
} else comparar('registrar 2026', r26.rp, r26.re);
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
    `${redondeos} montos a ${PESOS} pesos o menos: redondeos (el PHP recalculado con el auxilio en el comparador)`,
  );
}
console.log(`\n${comparaciones} comparaciones: ${diferencias} diferencias, ${esperadas} esperadas`);
process.exit(diferencias ? 1 : 0);
