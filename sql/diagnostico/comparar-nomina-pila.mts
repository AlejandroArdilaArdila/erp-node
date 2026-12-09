/**
 * Comparador de la planilla PILA (T9a): custom/nomina (PilaArchivo vía php/nomina-pila-copia.php,
 * una operación por proceso) contra erp-node (PilaService), cada uno en su COPIA y erp-node con los
 * permisos de producción. Primero guarda la configuración (códigos PILA de las entidades y datos
 * de la empresa) en las dos y compara lo guardado; después siembra las mismas novedades y casos en
 * las dos copias (incapacidad común y laboral, licencia no remunerada, de maternidad y de luto,
 * vacaciones disfrutadas y compensadas, suspensión, pensionado, salario alto con fondo de
 * solidaridad, bono no salarial, ingreso, retiro con liquidación de contrato, aprendiz, sin
 * municipio, aumento de salario después del mes) y compara el archivo plano campo por campo, los
 * avisos, el resumen y los aportes del empleador de varios meses. Las correcciones
 * (docs/pendientes-equipo.md, PILA) se marcan ESPERADA.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-pila.mts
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
const { ProvisionesRepositorio } =
  await import('../../libs/domain/src/nomina/provisiones/provisiones.repositorio.js');
const { PilaRepositorio } = await import('../../libs/domain/src/nomina/pila/pila.repositorio.js');
const { PilaService } = await import('../../libs/domain/src/nomina/pila/pila.service.js');
const { ANCHOS_DETALLE } = await import('../../libs/domain/src/nomina/pila/pila-formato.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_pila_php';
const COPIA_ERP = 'mercaboy_prueba_pila_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `pila-${process.pid}.sql`);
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
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const base = new BaseNominaRepositorio(dbErp);
const servicio = new PilaService(
  new PilaRepositorio(dbErp, base),
  new ProvisionesRepositorio(dbErp, base),
  new ParametrosNominaService(constantes, base),
  constantes,
  transacciones,
);
const actor = { id: 1, entity: 1, admin: true } as never;

/** Una llamada a PilaArchivo. */
const php = (operacion: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'display_errors=stderr',
      '-d',
      'date.timezone=America/Bogota',
      'sql/diagnostico/php/nomina-pila-copia.php',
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
const comparar = (nombre: string, a: unknown, b: unknown) =>
  json(a) === json(b)
    ? igual(nombre)
    : diferencia(nombre, `PHP ${json(a)?.slice(0, 400)} · ERP ${json(b)?.slice(0, 400)}`);

// ─── Configuración ─────────────────────────────────────────────────────────
console.log('Configuración PILA');
comparar('config inicial', php({ metodo: 'config' }), await servicio.config());
comparar(
  'entidades del mes 2026-02',
  php({ metodo: 'entidadesDelMes', anio: 2026, mes: 2 }),
  await servicio.entidadesDelMes(2026, 2),
);
const codigos = { 97: '230301', 54: 'eps 037', 37: 'CCF22', 7: '14-28' };
const cfg = {
  actividad_arl: '1-471-101',
  horas_dia: '7,5',
  tipo_aportante: '1',
  centro_trabajo: '2',
};
php({ metodo: 'guardarConfig', codigos, cfg });
await servicio.guardarConfig(actor, { codigos, config: cfg });
const guardado = async (db: Pool) => ({
  codigos: await q(
    db,
    'SELECT rowid, codigo_pila FROM llx_c_nomina_configuracion_seguridad_social WHERE codigo_pila IS NOT NULL ORDER BY rowid',
  ),
  constantes: await q(
    db,
    "SELECT name, value, entity FROM llx_const WHERE name LIKE 'NOMINA_PILA%' ORDER BY name",
  ),
});
comparar('lo guardado (códigos y constantes)', await guardado(dbPhp), await guardado(dbErpPool));
comparar('config guardada', php({ metodo: 'config' }), await servicio.config());
comparar(
  'entidades del mes 2026-02 con códigos',
  php({ metodo: 'entidadesDelMes', anio: 2026, mes: 2 }),
  await servicio.entidadesDelMes(2026, 2),
);

// ─── Casos sembrados en las dos copias ─────────────────────────────────────
const SIEMBRA = [
  // Incapacidad común (fin = día de regreso) y laboral
  "INSERT INTO llx_incapacidades (fk_user_creat, fk_user, fechaCreacion, dias, fechaInicio, fechaFin, origen) VALUES (1, 78, '2026-02-03', 4, '2026-02-03', '2026-02-07', 1)",
  "INSERT INTO llx_incapacidades (fk_user_creat, fk_user, fechaCreacion, dias, fechaInicio, fechaFin, origen) VALUES (1, 79, '2026-02-09', 2, '2026-02-09', '2026-02-11', 2)",
  // Licencias: no remunerada, maternidad (todo el mes) y luto (remunerada)
  "INSERT INTO llx_licencias (fk_user_creat, fk_object, fk_user, dias_tomados, fecha_ida, fecha_vuelta) VALUES (1, 100, 82, 3, '2026-02-10', '2026-02-13')",
  "INSERT INTO llx_licencias (fk_user_creat, fk_object, fk_user, dias_tomados, fecha_ida, fecha_vuelta) VALUES (1, 101, 83, 28, '2026-02-01', '2026-03-01')",
  "INSERT INTO llx_licencias (fk_user_creat, fk_object, fk_user, dias_tomados, fecha_ida, fecha_vuelta) VALUES (1, 103, 86, 5, '2026-02-16', '2026-02-21')",
  "UPDATE llx_nomina_liquidador SET valor_licencia_periodo = 300000 WHERE fk_user = 86 AND periodo_inicio = '2026-02-16'",
  // Vacaciones disfrutadas (fin = último día) y compensadas en dinero
  "INSERT INTO llx_vacaciones (fk_user_creat, fk_user, fecha, inicia_vacaciones, vuelve_vacaciones, dias_vacaciones, valor_vacaciones, vacaciones_trabajadas) VALUES (1, 87, '2026-02-10', '2026-02-16', '2026-02-20', 5, 400000, 0)",
  "UPDATE llx_nomina_liquidador SET valor_vacaciones_periodo = 400000, dias_descanso_vacaciones = 1 WHERE fk_user = 87 AND periodo_inicio = '2026-02-16'",
  "INSERT INTO llx_vacaciones (fk_user_creat, fk_user, fecha, inicia_vacaciones, vuelve_vacaciones, dias_vacaciones, valor_vacaciones, vacaciones_trabajadas) VALUES (1, 88, '2026-02-10', '2026-02-16', '2026-02-27', 8, 500000, 1)",
  "UPDATE llx_nomina_liquidador SET valor_vacaciones_periodo = 500000, total_devengado = total_devengado + 500000 WHERE fk_user = 88 AND periodo_inicio = '2026-02-16'",
  // Suspensión (inasistencia no remunerada)
  "INSERT INTO llx_inasistencias (fk_user_creat, fk_user, fecha, dias, fecha_inicio, fecha_fin, concepto, suspendido, remunerado) VALUES (1, 90, '2026-02-23', 2, '2026-02-23', '2026-02-25', 'Suspensión', 1, 0)",
  // Pensionado
  'UPDATE llx_user_extrafields SET pensionado = 1 WHERE fk_object = 91',
  // Salario alto: no exonerado y con fondo de solidaridad (2 %)
  'UPDATE llx_user SET salary = 36000000 WHERE rowid = 131',
  "UPDATE llx_nomina_liquidador SET basico = 36000000, total_devengado = 18000000, auxilio_transporte = 0 WHERE fk_user = 131 AND periodo_fin BETWEEN '2026-02-01' AND '2026-02-28'",
  // Bono no salarial grande (Ley 1393)
  "UPDATE llx_nomina_liquidador SET bono_ocasional = 2000000 WHERE fk_user = 92 AND periodo_inicio = '2026-02-16'",
  // Ingreso en el mes
  "UPDATE llx_user_extrafields SET fechaingreso = '2026-02-10' WHERE fk_object = 94",
  // Retiros con liquidación de contrato (95 con la misma fecha; 96 con otra en la ficha)
  "UPDATE llx_user SET dateemploymentend = '2026-02-20' WHERE rowid = 95",
  "UPDATE llx_user SET dateemploymentend = '2026-02-18' WHERE rowid = 96",
  "INSERT INTO llx_nomina_liquidacion_contrato (entity, fk_user, fecha_retiro, ibc, vacaciones, licencias, incapacidades, salud, pension, pension_empleador, caja, arl, anulada) VALUES (1, 95, '2026-02-20', 1000000, 200000, 0, 0, 40000, 40000, 120000, 48000, 5220, 0)",
  "INSERT INTO llx_nomina_liquidacion_contrato (entity, fk_user, fecha_retiro, ibc, vacaciones, licencias, incapacidades, salud, pension, pension_empleador, caja, arl, anulada) VALUES (1, 96, '2026-02-19', 600000, 0, 0, 0, 1, 1, 1, 1, 1, 0)",
  // Liquidación de contrato en un mes sin nómina (julio)
  "INSERT INTO llx_nomina_liquidacion_contrato (entity, fk_user, fecha_retiro, ibc, vacaciones, licencias, incapacidades, salud, pension, pension_empleador, caja, arl, anulada) VALUES (1, 102, '2026-07-10', 586968, 0, 0, 0, 23479, 23479, 70436, 23479, 3064, 0)",
  // Aprendiz, sin departamento y aumento de salario después del mes
  'UPDATE llx_user_extrafields SET tipo_contrato = 107 WHERE fk_object = 99',
  "UPDATE llx_user_extrafields SET departamento = '' WHERE fk_object = 100",
  'UPDATE llx_user SET salary = 4000000 WHERE rowid = 98',
];
for (const db of [dbPhp, dbErpPool]) for (const s of SIEMBRA) await db.query(s);

/** Campos de una línea de detalle. */
const campos = (linea: string): string[] => {
  const out: string[] = [];
  let p = 0;
  for (const a of ANCHOS_DETALLE) {
    out.push(linea.slice(p, p + a));
    p += a;
  }
  return out;
};
const DOC_PPT = '1010203047'; // 84, tipo_documento 48
// Salario de la ficha distinto del básico de las nóminas: 98 subió a 4.000.000 después del mes
// (tipo de salario y VST cambian con él); 131 subió a 36.000.000 solo en la nómina de febrero,
// así que en los otros meses su básico (3.400.000) lo deja exonerado (salud 4 %, sin SENA/ICBF)
const DOC_AUMENTO = '1010203061';
const DOC_SALARIO_ALTO = '1010203094';
const CAMPO_TIPO_DOC = 2;
const CAMPOS_SALARIO = [22, 39, 40]; // VST, salario, tipo de salario
const CAMPOS_EXONERACION = [39, 53, 54, 65, 66, 67, 68, 75, 94];

/** Diferencias esperadas de una línea (por documento y campos distintos); null si no lo es. */
const motivo = (doc: string, distintos: number[]): string | null => {
  const solo = (permitidos: number[]) => distintos.every((i) => permitidos.includes(i));
  if (doc === DOC_PPT && solo([CAMPO_TIPO_DOC])) return 'el PPT sale como PT, no CC';
  if (
    (doc === DOC_AUMENTO && solo(CAMPOS_SALARIO)) ||
    (doc === DOC_SALARIO_ALTO && solo(CAMPOS_EXONERACION))
  ) {
    return 'salario (y exoneración) con el básico de la nómina del mes, no el de la ficha de hoy';
  }
  return null;
};

console.log('Planilla');
for (const [anio, mes] of [
  [2026, 1],
  [2026, 2],
  [2026, 3],
  [2026, 6],
  [2026, 7],
]) {
  const nombre = `${anio}-${String(mes).padStart(2, '0')}`;
  const p = php({ metodo: 'generar', anio, mes });
  const e = (await servicio.generar(anio, mes)) as unknown as Record<string, unknown>;
  if (!p.ok || !e.ok) {
    comparar(
      `${nombre} sin planilla`,
      { ok: p.ok, avisos: p.avisos },
      { ok: e.ok, avisos: e.avisos },
    );
    continue;
  }
  const lp = String(p.txt).split('\n');
  const le = String(e.txt).split('\n');
  if (lp[0] === le[0]) igual(`${nombre} encabezado`);
  else diferencia(`${nombre} encabezado`, `\n    PHP ${lp[0]}\n    ERP ${le[0]}`);
  if (lp.length !== le.length)
    diferencia(`${nombre} líneas`, `PHP ${lp.length} · ERP ${le.length}`);
  const motivos = new Set<string>();
  let malas = 0;
  for (let i = 1; i < Math.max(lp.length, le.length); i++) {
    if (lp[i] === le[i]) continue;
    if (lp[i] === undefined || le[i] === undefined) continue;
    if (le[i].length !== 693) diferencia(`${nombre} línea ${i}`, `largo ${le[i].length}`);
    const cp = campos(lp[i]);
    const ce = campos(le[i]);
    const distintos = cp.map((_, k) => k).filter((k) => cp[k] !== ce[k]);
    const doc = cp[3].trim();
    const m = motivo(doc, distintos);
    if (m) motivos.add(m);
    else {
      malas++;
      diferencia(
        `${nombre} línea ${i} (${doc})`,
        distintos.map((k) => `campo ${k + 1}: PHP "${cp[k]}" ERP "${ce[k]}"`).join('; '),
      );
    }
  }
  if (malas === 0) {
    if (motivos.size > 0)
      esperada(`${nombre} detalle (${le.length - 1} líneas)`, [...motivos].join('; '));
    else igual(`${nombre} detalle (${le.length - 1} líneas)`);
  }
  comparar(`${nombre} avisos (${(e.avisos as string[]).length})`, p.avisos, e.avisos);
  if (env.VER_AVISOS) for (const a of e.avisos as string[]) console.log(`      · ${a}`);
  for (const k of [
    'resumen',
    'aportes_empleador',
    'faltan_codigos',
    'borrador',
    'nombre_archivo',
  ]) {
    comparar(`${nombre} ${k}`, p[k], e[k]);
  }
  const porP = p.aportes_por_empleado as Record<string, Record<string, unknown>>;
  const porE = e.aportes_por_empleado as Record<string, Record<string, unknown>>;
  const redondear = (x: Record<string, Record<string, unknown>>) =>
    Object.fromEntries(
      Object.entries(x)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([k, v]) => [
          k,
          {
            ...v,
            pension: Number(v.pension).toFixed(2),
            caja: Number(v.caja).toFixed(2),
            arl: Number(v.arl).toFixed(2),
          },
        ]),
    );
  comparar(`${nombre} aportes por empleado`, redondear(porP), redondear(porE));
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
