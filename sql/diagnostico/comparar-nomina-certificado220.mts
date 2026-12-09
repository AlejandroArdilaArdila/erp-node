/**
 * Comparador del certificado de ingresos y retenciones, Formulario 220 (T9b): custom/nomina
 * (Certificado220.service.php y PerfilApi vía php/nomina-certificado220-copia.php, una operación
 * por proceso) contra erp-node (Certificado220Service), cada uno en su COPIA y erp-node con los
 * permisos de producción.
 *
 * 1. Con los datos del origen: años, datos y casillas de varios empleados. Dolibarr suma también
 *    las nóminas activas sin liquidar (status 1), erp-node solo las liquidadas: ESPERADA.
 * 2. Las nóminas activas se pasan a status 0 en las dos copias (las dos las ignoran) y se siembran
 *    los mismos casos: prima, vacaciones y cesantías pagadas por egreso (validado, anulado y de
 *    otro año), anticipos de prima y de vacaciones, liquidación de contrato con fila guardada y sin
 *    ella, contrato de servicios, nombres compuestos y tipo de documento 0. Se compara la
 *    respuesta completa, las casillas que irían al PDF con las de pantalla y los errores del PDF.
 * 3. NIT con DV en MAIN_INFO_SIREN: ESPERADA.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-certificado220.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const { HttpException } = await import('@nestjs/common');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { BaseNominaRepositorio } =
  await import('../../libs/domain/src/nomina/comun/base-nomina.repositorio.js');
const { Certificado220Repositorio } =
  await import('../../libs/domain/src/nomina/certificado220/certificado220.repositorio.js');
const { Certificado220Service } =
  await import('../../libs/domain/src/nomina/certificado220/certificado220.service.js');
const { aplicarCasillas, casillasVacias } =
  await import('../../libs/domain/src/nomina/certificado220/certificado220.js');
const { dec } = await import('../../libs/domain/src/nomina/prestaciones/redondeo.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_c220_php';
const COPIA_ERP = 'mercaboy_prueba_c220_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `c220-${process.pid}.sql`);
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
      { env: mysqlEnv },
    );
  }
});
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const base = new BaseNominaRepositorio(dbErp);
const actor = { id: 1, entity: 1, admin: true } as never;

/** Una llamada al puente PHP. */
const php = (operacion: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'display_errors=stderr',
      '-d',
      'date.timezone=America/Bogota',
      'sql/diagnostico/php/nomina-certificado220-copia.php',
    ],
    {
      env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify(operacion) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP ${String(operacion.metodo)}: ${r.stderr.toString()}`);
  const v = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as {
    ok: boolean;
    r?: unknown;
    error?: string;
  };
  if (!v.ok) throw new Error(`PHP ${String(operacion.metodo)}: ${v.error}`);
  return v.r as Record<string, unknown>;
};

/**
 * Liquidación de contrato recalculada (camino sin fila guardada): la que da el PHP de la copia, así
 * se prueba que erp-node toma los campos correctos.
 */
let llamadasLiquidacion = 0;
const liquidacionContrato = {
  liquidacion: (_a: unknown, id: number) => {
    llamadasLiquidacion++;
    return Promise.resolve(php({ metodo: 'liquidacion', id, anio: 2026 }));
  },
};
const servicio = new Certificado220Service(
  new Certificado220Repositorio(dbErp, base),
  constantes,
  liquidacionContrato as never,
);

let iguales = 0;
let esperadas = 0;
let diferencias = 0;
const igual = (nombre: string) => {
  iguales++;
  console.log(`  igual      ${nombre}`);
};
const esperada = (nombre: string, motivo: string) => {
  esperadas++;
  console.log(`  ESPERADA   ${nombre} — ${motivo}`);
};
const diferencia = (nombre: string, detalle: string) => {
  diferencias++;
  console.log(`  DIFERENCIA ${nombre}: ${detalle}`);
};
const json = (v: unknown) => JSON.stringify(v);
/** Rutas que difieren entre dos valores JSON. */
const rutas = (a: unknown, b: unknown, r = ''): string[] => {
  if (json(a) === json(b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ks = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...ks].flatMap((k) =>
      rutas((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${r}.${k}`),
    );
  }
  return [`${r}: PHP ${json(a)} · ERP ${json(b)}`];
};
const comparar = (nombre: string, a: unknown, b: unknown) =>
  json(a) === json(b) ? igual(nombre) : diferencia(nombre, rutas(a, b).slice(0, 12).join('; '));

const ambas = async (sentencias: string[]) => {
  for (const db of [dbPhp, dbErpPool]) for (const s of sentencias) await q(db, s);
};
const erpError = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return { status: 200 };
  } catch (e) {
    if (!(e instanceof HttpException)) throw e;
    const r = e.getResponse() as { error?: string };
    return { status: e.getStatus(), error: r.error };
  }
};
const consultar = (id: number, anio: number) =>
  [php({ metodo: 'consultar', id, anio }), servicio.consultar(actor, id, anio)] as const;

// ─── 1. Datos del origen ──────────────────────────────────────────────────
console.log('1. Datos del origen (nóminas activas sin liquidar incluidas en Dolibarr)');
const empleados = (
  await q(
    dbPhp,
    'SELECT DISTINCT fk_user FROM llx_nomina_liquidador WHERE status <> 0 ORDER BY fk_user LIMIT 8',
  )
).map((f) => Number(f.fk_user));
const activas = new Set(
  (await q(dbPhp, 'SELECT DISTINCT fk_user FROM llx_nomina_liquidador WHERE status IN (1, 3)')).map(
    (f) => Number(f.fk_user),
  ),
);
for (const id of empleados) {
  const [p, e] = consultar(id, 2026);
  const ee = await e;
  if (json(p) === json(ee)) igual(`consultar ${id}`);
  else if (activas.has(id)) {
    esperada(
      `consultar ${id}`,
      'Dolibarr suma también las nóminas activas sin liquidar o anuladas (status <> 0); erp-node solo las liquidadas',
    );
  } else
    diferencia(`consultar ${id}`, `PHP ${json(p).slice(0, 400)} · ERP ${json(ee).slice(0, 400)}`);
}

// ─── 2. Casos sembrados ──────────────────────────────────────────────────
console.log('2. Casos sembrados (nóminas activas fuera en las dos copias)');
await ambas([
  'UPDATE llx_nomina_liquidador SET status = 0 WHERE status IN (1, 3)',
  'UPDATE llx_user_extrafields SET tipo_contrato = 106 WHERE fk_object = 78',
  "UPDATE llx_user SET lastname = ' DE LA  CRUZ   PEREZ ', firstname = 'ANA  MARIA JOSE' WHERE rowid = 83",
  "UPDATE llx_user_extrafields SET tipo_documento = '0' WHERE fk_object = 86",
  `INSERT INTO llx_integros_comprobantes_egresos
     (rowid, ref, tipo, fk_soc, estado, fecha_recibido, date_creation, date_modif, fk_user_creat) VALUES
     (900001, 'CE-C220-1', 1, 1, 10, '2026-03-10 10:00:00', '2026-03-10 10:00:00', '2026-03-10 10:00:00', 1),
     (900002, 'CE-C220-2', 1, 1, 20, '2026-03-10 10:00:00', '2026-03-10 10:00:00', '2026-03-10 10:00:00', 1),
     (900003, 'CE-C220-3', 1, 1, 10, '2025-12-20 10:00:00', '2025-12-20 10:00:00', '2025-12-20 10:00:00', 1),
     (900004, 'CE-C220-4', 1, 1, 10, '2026-02-25 10:00:00', '2026-02-25 10:00:00', '2026-02-25 10:00:00', 1)`,
  "INSERT INTO llx_prima (fk_user, valor_prima, fk_egreso, fk_user_creat, fecha, semestre) VALUES (79, 650000.4, 900001, 1, '2026-01-31', 1), (79, 99999, 900002, 1, '2026-01-31', 1)",
  'INSERT INTO llx_vacaciones (fk_user, valor_vacaciones, fk_egreso, fk_user_creat) VALUES (79, 420000, 900001, 1), (79, 77777, 900003, 1)',
  'INSERT INTO llx_cesantias (fk_user, valor_cesantias, fk_egreso, fk_user_creat) VALUES (79, 1300000, 900001, 1), (79, 999999, 900002, 1), (79, 500000, 900003, 1)',
  `INSERT INTO llx_nomina_prima_anticipos (fk_user, anio, semestre, fecha_pago, valor, retencion, fk_egreso, fk_user_creat)
     VALUES (79, 2026, 1, '2026-03-10', 200000, 1500, 900001, 1), (79, 2026, 1, '2026-03-10', 88888, 100, 900002, 1)`,
  `INSERT INTO llx_nomina_vacaciones_pagos (fk_user_creat, fk_vacacion, fk_user, origen, fk_egreso, fecha_pago, valor_descanso, salud, pension, fondo_solidaridad, retencion, neto)
     VALUES (1, 1, 79, 'anticipo', 900001, '2026-03-10', 55000, 4000, 4000, 500, 700, 1),
            (1, 1, 79, 'nomina', 900001, '2026-03-10', 66666, 1, 1, 1, 1, 1)`,
  "UPDATE llx_user_extrafields SET liquidation_date = '2026-02-20', liquidation_fk_egreso = 900004 WHERE fk_object IN (80, 82)",
]);
const liq80 = php({ metodo: 'liquidacion', id: 80, anio: 2026 });
if (!liq80 || typeof liq80 !== 'object' || !('liquidacion_base' in liq80)) {
  diferencia('sembrar liquidación', `getLiquidacion del PHP no devolvió datos: ${json(liq80)}`);
} else {
  const v = (k: string) => Number(liq80[k] ?? 0);
  await ambas([
    `INSERT INTO llx_nomina_liquidacion_contrato (entity, fk_user, fecha_retiro, sueldo, auxilio, prima, cesantias, intereses, vacaciones, bono, salud, pension, fk_egreso, anulada)
       VALUES (1, 80, '2026-02-20', ${v('liquidacion_base')}, ${v('aux_trans_base')}, ${v('valor_prima')}, ${v('valor_cesantias')}, ${v('interes_cesantias')}, ${v('vacaciones_valor')}, ${v('bono')}, ${v('salud_resumen')}, ${v('pension_resumen')}, 900004, 0),
              (1, 80, '2026-02-20', 9999999, 9999999, 9999999, 9999999, 9999999, 9999999, 9999999, 9999999, 9999999, 900004, 1)`,
  ]);
}

for (const id of [78, 79, 80, 82, 83, 84, 86, 87]) {
  const [p, e] = consultar(id, id === 87 ? 2025 : 2026);
  const ee = await e;
  comparar(`consultar ${id}${id === 87 ? ' (año sin nómina: el más reciente)' : ''}`, p, ee);
  if (ee.status === 1 && [79, 80, 82].includes(id)) {
    const c = ee.datos.casillas;
    const llenas = Object.entries(c).filter(([, v]) => v !== 0);
    console.log(
      `             casillas con valor: ${llenas.map(([k, v]) => `${k}=${v}`).join(' ')}`,
    );
  }
}
comparar(
  'consultar sin empleado',
  php({ metodo: 'consultar', id: 999999, anio: 2026 }),
  await servicio.consultar(actor, 999999, 2026),
);
if (llamadasLiquidacion !== 1) {
  diferencia(
    'liquidación sin fila guardada',
    `se recalculó ${llamadasLiquidacion} veces (debía ser 1: el empleado 82)`,
  );
} else igual('liquidación: guardada para 80, recalculada solo para 82 (sin fila)');

// Casillas del PDF con las de pantalla.
const enviadas = { '37': 120400.6, '55': '250000', '52': 1, '99': 5, '36': 1234567 };
const pCas = php({ metodo: 'casillasPdf', id: 79, anio: 2026, casillas: enviadas });
const datos79 = await servicio.consultar(actor, 79, 2026);
const base79 = casillasVacias();
if (datos79.status === 1) {
  for (const [k, v] of Object.entries(datos79.datos.casillas)) base79.set(Number(k), dec(v));
}
const eCas = aplicarCasillas(base79, enviadas);
comparar(
  'casillas del PDF con las de pantalla',
  pCas,
  eCas && Object.fromEntries([...eCas].map(([n, v]) => [String(n), v.aNumero()])),
);
const negativa = aplicarCasillas(base79, { '37': -5000 });
if (negativa === null)
  esperada('casilla negativa', 'Dolibarr la ponía en el PDF; erp-node responde 400');
else diferencia('casilla negativa', 'erp-node la aceptó');

// Errores del PDF.
for (const [nombre, id, cuerpo] of [
  ['pdf sin año', 79, {}],
  ['pdf año sin nómina', 79, { anio: 2025 }],
  ['pdf contrato de servicios', 78, { anio: 2026 }],
  ['pdf correcto', 79, { anio: 2026, numeroFormulario: ' 123 ', casillas: enviadas }],
] as Array<[string, number, Record<string, unknown>]>) {
  const p = php({ metodo: 'pdf', id, cuerpo: { ...cuerpo, idUser: id } });
  const e = await erpError(() => servicio.pdf(actor, id, cuerpo));
  comparar(nombre, { status: p.status, error: p.error }, e);
}

// ─── 3. NIT con DV ─────────────────────────────────────────────────────────
console.log('3. NIT guardado con el dígito de verificación');
await ambas(["UPDATE llx_const SET value = '830075637-4' WHERE name = 'MAIN_INFO_SIREN'"]);
{
  const [p, e] = consultar(79, 2026);
  const ee = await e;
  const rp = (p.datos as Record<string, unknown>).retenedor;
  const re = ee.status === 1 ? ee.datos.retenedor : null;
  if (json(rp) === json(re)) igual('retenedor con NIT-DV');
  else {
    esperada(
      'retenedor con NIT-DV',
      `Dolibarr pega el DV al NIT (${json(rp)}); erp-node lo quita (${json(re)})`,
    );
  }
}

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await Promise.all([dbPhp.end(), dbErpPool.end(), dbErpServicios.end()]);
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
process.exit(diferencias > 0 ? 1 : 0);
