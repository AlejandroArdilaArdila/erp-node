/**
 * Comparador de la liquidación de contrato (T7b): custom/nomina (php/nomina-liquidacion-contrato-copia.php:
 * NominaApi getLiquidation, getPdfLiquidation y setLiquidationInitial) contra erp-node
 * (LiquidacionContratoService), cada uno en su COPIA y erp-node con los permisos de producción.
 *
 * Pasos: calcular la liquidación de cuatro empleados (contratos 103, 104 y 105; con inicio de
 * prestaciones, promedio variable, préstamos y bono; y un despido sin justa causa); aprobarla
 * (getPdfLiquidation) y comparar lo guardado en llx_user_extrafields y la liquidación reabierta;
 * reiniciarla. Las diferencias ESPERADAS son las correcciones de docs/pendientes-equipo.md
 * (liquidación de contrato), y las de los totales se verifican: la diferencia es exactamente la de
 * las vacaciones en pesos y la indemnización.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-nomina-liquidacion-contrato.mts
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
const { LiquidacionContratoRepositorio } =
  await import('../../libs/domain/src/nomina/liquidacion-contrato/liquidacion-contrato.repositorio.js');
const { LiquidacionContratoService } =
  await import('../../libs/domain/src/nomina/liquidacion-contrato/liquidacion-contrato.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_retiro_php';
const COPIA_ERP = 'mercaboy_prueba_retiro_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `retiro-${process.pid}.sql`);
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
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-retiro-erp');
const servicio = new LiquidacionContratoService(
  new LiquidacionContratoRepositorio(dbErp, base),
  parametros,
  constantes,
  new CalculoTurnosService(turnosRepo, base, parametros),
  new PeriodosCerradosService(new BloqueosPeriodosRepositorio(dbErp), constantes, transacciones),
  transacciones,
  reloj,
  { dolibarrDocumentsRoot: DOCS_ERP } as never,
);
const usuario = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 };

const php = (metodo: string, id: number, cuerpo: Record<string, unknown> = {}): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/nomina-liquidacion-contrato-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify({ metodo, id, cuerpo }) },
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
const LIMITE = Number(env.LIMITE_DIFS ?? 12);
function comparar(que: string, a: unknown, b: unknown, ignorar: string[] = [], tolerancia = 0) {
  comparaciones++;
  const difs: string[] = [];
  const recorrer = (x: unknown, y: unknown, ruta: string) => {
    if (difs.length >= LIMITE) return;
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

// ── Diferencias esperadas (docs/pendientes-equipo.md, liquidación de contrato) ───────────────
/** Campos que solo trae erp-node (nuevos) o que el PHP calculaba de otra forma (correcciones). */
const ESPERADOS: Array<{ campos: string[]; motivo: string }> = [
  {
    campos: [
      'contrato_civil',
      'dias_no_computables',
      'fondo_solidaridad_resumen',
      'ajustes.retiro',
      'aprobacion',
    ],
    motivo:
      'campos nuevos (contrato civil, días no computables, fondo de solidaridad, retiro, aprobación)',
  },
  {
    campos: [
      'indemnizacion',
      'adicionales_primer_year',
      'indemnizacion_adicional',
      'indemnizacion_primer_year',
      'indemnizacion_total',
      'resumen_liquidacion.devengos.indemnizacion',
    ],
    motivo:
      'indemnización del art. 64 CST con sinJustaCausa (el PHP: solo contrato 106, y fallaba)',
  },
  {
    campos: [
      'dias_trabajados_vacaciones',
      'total_dias_restantes_vacaciones',
      'vacaciones_valor',
      'resumen_liquidacion.devengos.vacaciones',
      'vacaciones_faltantes',
    ],
    motivo: 'vacaciones: el PHP contaba un día menos; vacaciones_faltantes eran días ÷ pesos × 30',
  },
  {
    campos: [
      'total_devengos',
      'valor_liquidacion',
      'resumen_liquidacion.neto',
      'resumen_liquidacion.total_devengos',
    ],
    motivo: 'totales con las vacaciones en pesos (se verifica abajo que la diferencia es esa)',
  },
  {
    campos: ['cesantias_resumen_interes'],
    motivo: 'un solo valor de intereses de cesantías, redondeado',
  },
  { campos: ['devengado_acumulado_prima'], motivo: 'dinero como número, no texto con formato' },
  {
    campos: ['dias_desde_ultima_liq'],
    motivo: 'días desde la última liquidación completos (el PHP: solo la parte de días)',
  },
  {
    campos: [
      'horas_extras.advertencias',
      'horas_extras.tipos',
      'resumen_liquidacion.deducciones.fondo_solidaridad',
    ],
    motivo: 'horas extra con el modelo único de recargos (nombres y advertencias de porcentajes)',
  },
  {
    campos: ['prima_ya_pagada'],
    motivo: 'prima_ya_pagada siempre presente (el PHP solo si ya se pagó)',
  },
];
const motivosVistos = new Map<string, number>();
const n = (v: unknown) => Number(v ?? 0) || 0;
const leer = (o: unknown, ruta: string): unknown =>
  ruta
    .split('.')
    .reduce<unknown>(
      (x, k) => (x && typeof x === 'object' ? (x as Record<string, unknown>)[k] : undefined),
      o,
    );

/** La liquidación del PHP contra la de erp-node: lo esperado aparte y verificado, el resto igual. */
function compararLiquidacion(que: string, a: unknown, b: unknown) {
  const p = a as Record<string, unknown>;
  const e = b as Record<string, unknown>;
  if (!p || !e || 'excepcionErp' in e || 'excepcion' in p) {
    comparar(que, a, b);
    return;
  }
  const ignorar: string[] = [];
  for (const x of ESPERADOS) {
    const difiere = x.campos.some(
      (c) => JSON.stringify(normalizar(leer(p, c))) !== JSON.stringify(normalizar(leer(e, c))),
    );
    ignorar.push(...x.campos);
    if (difiere) motivosVistos.set(x.motivo, (motivosVistos.get(x.motivo) ?? 0) + 1);
  }
  // inicio_cesantia: el PHP mostraba el inicio de prestaciones aunque contaba desde el año anterior
  // al retiro; erp-node muestra la fecha con que cuenta. Solo es esperada si días y valor coinciden.
  if (
    p.inicio_cesantia !== e.inicio_cesantia &&
    n(p.dias_trabajados_cesantias) === n(e.dias_trabajados_cesantias) &&
    n(p.valor_cesantias) === n(e.valor_cesantias)
  ) {
    ignorar.push('inicio_cesantia');
    const m = 'inicio de cesantías: la fecha con que se cuentan (mismos días y valor)';
    motivosVistos.set(m, (motivosVistos.get(m) ?? 0) + 1);
  }
  // ajustes.fechas: [] en PHP (arreglo vacío) es {} en erp-node
  const pa = p.ajustes as Record<string, unknown> | undefined;
  if (pa && Array.isArray(pa.fechas) && pa.fechas.length === 0) pa.fechas = {};
  comparar(que, p, e, ignorar);

  // Verificaciones de lo esperado
  const diasP = n(p.total_dias_restantes_vacaciones);
  const diasE = n(e.total_dias_restantes_vacaciones);
  // un día trabajado más = 15/360 de día de vacaciones
  if (Math.abs(diasE - diasP - 15 / 360) > 0.011 && diasE !== diasP) {
    comparar(`${que}: un día más de vacaciones`, diasP + 15 / 360, diasE);
  }
  const rp = p.resumen_liquidacion as Record<string, unknown>;
  const re = e.resumen_liquidacion as Record<string, unknown>;
  // más la indemnización (sin justa causa), que el PHP no calculaba
  const difVac =
    n(e.vacaciones_valor) -
    n(p.vacaciones_valor) +
    n(leer(e, 'resumen_liquidacion.devengos.indemnizacion')) -
    n(leer(p, 'resumen_liquidacion.devengos.indemnizacion'));
  comparar(
    `${que}: neto del resumen = el del PHP + la diferencia de vacaciones`,
    Math.round(n(rp.neto) + difVac),
    Math.round(n(re.neto)),
    [],
    1,
  );
  comparar(
    `${que}: total devengado = el del PHP (sin vacaciones_faltantes) + vacaciones en pesos`,
    Math.round(n(p.total_devengos) - n(p.vacaciones_faltantes) + n(e.vacaciones_valor)),
    Math.round(n(e.total_devengos)),
    [],
    1,
  );
}

console.log('Calcular');
const CASOS: Array<{ id: number; q: Record<string, unknown> }> = [
  { id: 78, q: { finContrato: '2026-05-31' } },
  { id: 79, q: { finContrato: '2026-05-31', inicioSociales: '2026-01-01' } },
  {
    id: 82,
    q: {
      finContrato: '2026-05-20',
      promedioVariable: '150000',
      pendientes: '50000',
      bono: '20000',
    },
  },
  { id: 80, q: { finContrato: '2026-05-15' } },
  { id: 78, q: { finContrato: '2026-05-31', sinJustaCausa: '1' } },
];
for (const c of CASOS) {
  compararLiquidacion(
    `liquidación ${c.id} ${JSON.stringify(c.q)}`,
    php('getLiquidation', c.id, c.q),
    await erp(() => servicio.liquidacion(usuario, c.id, c.q)),
  );
}

const extra = (db: Pool, id: number) =>
  q(db, `SELECT * FROM llx_user_extrafields WHERE fk_object = ?`, [id]).then((f) =>
    f.map((r) => {
      const o = Object.fromEntries(Object.entries(r).filter(([k]) => k.startsWith('liquidation_')));
      // Los ajustes guardados: erp-node agrega el retiro (sin justa causa, fin pactado)
      if (typeof o.liquidation_ajustes === 'string') {
        const a = JSON.parse(o.liquidation_ajustes) as Record<string, unknown>;
        if (Array.isArray(a.fechas) && a.fechas.length === 0) a.fechas = {};
        if ('retiro' in a) {
          delete a.retiro;
          retiroGuardado++;
        }
        o.liquidation_ajustes = a;
      }
      return o;
    }),
  );
let retiroGuardado = 0;

console.log('Aprobar');
const aprobacion = {
  razon: 'Renuncia voluntaria',
  finContrato: '2026-05-31T17:00',
  inicioSociales: '2024-03-01',
  promedioVariable: '100000',
  pendientes: '30000',
  bono: '10000',
};
{
  const a = php('getPdfLiquidation', 78, aprobacion);
  const b = await erp(() => servicio.aprobar(usuario, 78, aprobacion));
  const pdf = String((a as { message?: unknown }).message ?? '');
  const ok = (b as { pdf_pendiente?: boolean }).pdf_pendiente === true;
  if (pdf.endsWith('liquidacion-usuario-78.pdf') && ok) {
    esperada(
      'aprobar: el PHP generaba el PDF; erp-node guarda y devuelve la liquidación (PDF desde Dolibarr)',
    );
  } else {
    comparar('aprobar: respuesta', a, b);
  }
  comparar(
    'aprobar: liquidation_* del empleado',
    await extra(dbPhp, 78),
    await extra(dbErpPool, 78),
  );
  // Reabrir sin parámetros: lo aprobado
  compararLiquidacion(
    'reabrir lo aprobado',
    php('getLiquidation', 78, {}),
    (b as { liquidacion?: unknown }).liquidacion
      ? { ...(b as { liquidacion: Record<string, unknown> }).liquidacion, razon: undefined }
      : b,
  );
}

console.log('Reiniciar');
{
  const a = php('setLiquidationInitial', 78);
  const b = await erp(() => servicio.reiniciar(usuario, 78));
  comparar('reiniciar: respuesta', a, b);
  comparar(
    'reiniciar: liquidation_* del empleado',
    await extra(dbPhp, 78),
    await extra(dbErpPool, 78),
  );
}

console.log('Aprobar sin inicio de prestaciones');
{
  const vistaErp = (await servicio.liquidacion(usuario, 79, { finContrato: '2026-05-31' })) as {
    resumen_liquidacion: unknown;
  };
  const cuerpo = { razon: 'Terminación del contrato', finContrato: '2026-05-31T00:00' };
  const rPhp = php('getPdfLiquidation', 79, cuerpo);
  if (!String((rPhp as { message?: unknown }).message ?? '').endsWith('.pdf')) {
    comparar('aprobar sin inicio: respuesta del PHP', '…/liquidacion-usuario-79.pdf', rPhp);
  }
  await erp(() => servicio.aprobar(usuario, 79, cuerpo));
  const [p] = await extra(dbPhp, 79);
  const [e] = await extra(dbErpPool, 79);
  // El PHP intentaba guardar la fecha de ingreso, que Dolibarr da como timestamp: el UPDATE fallaba
  // (fecha inválida), no guardaba nada y respondía que había aprobado (y generaba el PDF).
  if (p && p.liquidation_status === null && e?.liquidation_status === 0) {
    esperada(
      'aprobar sin inicio de prestaciones: el PHP no guardaba nada (UPDATE con la fecha de ingreso como timestamp) y decía que sí; erp-node guarda la aprobación con el inicio vacío',
    );
    if (e.liquidation_inicio_sociales !== null) {
      comparar(
        'aprobar sin inicio: erp-node guarda el inicio vacío',
        null,
        e.liquidation_inicio_sociales,
      );
    }
  } else {
    comparar('aprobar sin inicio: liquidation_* del empleado', [p], [e]);
  }
  // erp-node: la aprobada es la que se vio; el PHP la cambiaba al reabrir
  const reabiertaErp = (await servicio.liquidacion(usuario, 79, {})) as {
    resumen_liquidacion: unknown;
  };
  comparar(
    'aprobar sin inicio: erp-node reabre lo mismo que se vio',
    normalizar(vistaErp.resumen_liquidacion),
    normalizar(reabiertaErp.resumen_liquidacion),
  );
}

if (retiroGuardado) {
  esperada('liquidation_ajustes guarda además el retiro (sin justa causa, fin pactado)');
}
for (const [m, veces] of motivosVistos) esperada(`${m} (${veces} liquidación(es))`);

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
