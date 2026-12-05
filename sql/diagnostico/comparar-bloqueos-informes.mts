/**
 * Comparador de Bloqueos de periodos, etapa 3 (informes y cierre automático): integros
 * (php/bloqueos-periodos-copia.php: BloqueosConfApi y PeriodoBloqueoCron reales) contra erp-node,
 * cada uno en su COPIA de mercaboy. Compara: documentos tardíos (resumen, detalle y configuración),
 * simulación del cierre, listado de la DIAN (carga, resumen del mes, marcar), anexo del acta (las 4
 * hojas leídas con PhpSpreadsheet), el acta (que las dos generen PDF; del de erp-node se extrae el
 * texto) y el cierre automático con sus avisos en la campana. Las correcciones se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bloqueos-informes.mts
 *   DETALLE=1 … muestra también el detalle de las diferencias esperadas
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { inflateSync } = await import('node:zlib');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const C = '../../libs/domain/src/contabilidad/';
const { BloqueosPeriodosRepositorio } = await import(`${C}bloqueos-periodos.repositorio.js`);
const { RevisionCierreRepositorio } = await import(`${C}revision-cierre.repositorio.js`);
const { RevisionCierreService } = await import(`${C}revision-cierre.service.js`);
const { OperacionBloqueosService } = await import(`${C}operacion-bloqueos.service.js`);
const { InformesCierreRepositorio } = await import(`${C}informes-cierre.repositorio.js`);
const { TardiosService } = await import(`${C}tardios.service.js`);
const { RadianRepositorio } = await import(`${C}radian.repositorio.js`);
const { RadianService } = await import(`${C}radian.service.js`);
const { SimulacionCierreService } = await import(`${C}simulacion-cierre.service.js`);
const { ActaCierreService } = await import(`${C}acta-cierre.service.js`);
const { CierreAutomaticoService } = await import(`${C}cierre-automatico.service.js`);
const { NotificacionesRepositorio } =
  await import('../../libs/domain/src/informes/notificaciones.repositorio.js');
const { NotificacionesService } =
  await import('../../libs/domain/src/informes/notificaciones.service.js');
const { CanalTiempoReal } = await import('../../libs/domain/src/tiempo-real/canal-tiempo-real.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { crearXlsx } = await import('../../libs/shared/src/archivos/xlsx.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_bloqueos_inf_php';
const COPIA_ERP = 'mercaboy_prueba_bloqueos_inf_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const carpeta = mkdtempSync(join(tmpdir(), 'bloqueos-inf-'));
const volcado = join(carpeta, 'copia.sql');
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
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
// MySQL 9 no trae MD5(): integros la necesita para la foto (ver comparar-bloqueos-operacion.mts)
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    COPIA_PHP,
    '-e',
    'CREATE FUNCTION MD5(s LONGTEXT) RETURNS CHAR(32) DETERMINISTIC RETURN LEFT(SHA2(s, 256), 32)',
  ],
  { env: mysqlEnv },
);

const pool = (database: string) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Json = Record<string, unknown>;
type Filas = Json[];
type Db = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const q = async (db: Db, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];
const ambas = async (s: string, p: unknown[] = []) => {
  await q(dbPhp, s, p);
  await q(dbErpPool, s, p);
};
// Sin api_key, la campana de integros no intenta avisar por el socket del servidor real
await ambas('UPDATE llx_user SET api_key = NULL');

const correrPhp = (operacion: unknown): unknown => {
  // El PHP del servidor no tiene zona horaria (UTC): integros calcula "hoy" en UTC (corregido en
  // erp-node). Aquí corre con la zona local para comparar la lógica del mismo día.
  const zona = `date.timezone=${env.TZ ?? 'America/Bogota'}`;
  const r = spawnSync('php83', ['-d', zona, 'sql/diagnostico/php/bloqueos-periodos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify(operacion) },
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null');
};
const php = (metodo: string, cuerpo: unknown = {}, get: Json = {}) =>
  correrPhp({ metodo, cuerpo, get }) as Json & Json[];

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const reloj = new Reloj();
const repo = new BloqueosPeriodosRepositorio(dbErp);
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpPool as never);
const revision = new RevisionCierreService(new RevisionCierreRepositorio(dbErp), repo, constantes);
const operacion = new OperacionBloqueosService(repo, revision, constantes, transacciones, reloj);
const informes = new InformesCierreRepositorio(dbErp);
const tardios = new TardiosService(informes, repo, constantes, transacciones, reloj);
const radian = new RadianService(
  new RadianRepositorio(dbErp),
  revision,
  repo,
  constantes,
  transacciones,
);
const simulacion = new SimulacionCierreService(informes, operacion, tardios, constantes, reloj);
const directorio = new DirectorioUsuariosService(new UsuariosRepositorio(dbErp, {} as never));
const actas = new ActaCierreService(informes, repo, directorio, constantes, reloj);
const cierre = new CierreAutomaticoService(
  operacion,
  revision,
  tardios,
  repo,
  informes,
  new NotificacionesService(new NotificacionesRepositorio(dbErp), new CanalTiempoReal(), reloj),
  directorio,
  constantes,
  reloj,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (f: () => Promise<unknown>): Promise<Json> => {
  try {
    return (await f()) as Json;
  } catch (e) {
    const r = (e as { response?: Json }).response;
    return r && typeof r === 'object' && 'error' in r ? r : { error: String(e) };
  }
};

/** Números (y textos numéricos) a 2 decimales y claves ordenadas, para comparar sin formato. */
const norm = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, norm((v as Json)[k])]),
    );
  }
  if (typeof v === 'number' || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))) {
    const r = Math.round(Number(v) * 100) / 100;
    return Object.is(r, -0) ? 0 : r;
  }
  return v;
};

/**
 * Productos con inventario negativo con la misma cantidad: integros no fija el orden; erp-node
 * desempata por producto y bodega (ver comparar-bloqueos-operacion.mts).
 */
const ordenarEmpates = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(ordenarEmpates);
  if (v && typeof v === 'object') {
    const o = Object.fromEntries(
      Object.entries(v as Json).map(([k, x]) => [k, ordenarEmpates(x)]),
    ) as Json;
    if (o.codigo === 'inventario_negativo' && Array.isArray(o.filas)) {
      if (Number(o.cantidad) > (o.filas as Json[]).length) {
        o.filas = (o.filas as Json[]).map((f) => Number(f.cantidad)).sort((a, b) => a - b);
        return o;
      }
      o.filas = [...(o.filas as Json[])].sort(
        (a, b) =>
          Number(a.cantidad) - Number(b.cantidad) ||
          Number(a.id) - Number(b.id) ||
          String(a.bodega).localeCompare(String(b.bodega)),
      );
    }
    return o;
  }
  return v;
};

let diferencias = 0;
const comparar = (nombre: string, p: unknown, e: unknown, esperada?: string) => {
  const a = JSON.stringify(norm(ordenarEmpates(p)));
  const b = JSON.stringify(norm(ordenarEmpates(e)));
  if (a === b) console.log(`  igual      ${nombre}`);
  else if (esperada) {
    console.log(`  ESPERADA   ${nombre} — ${esperada}`);
    if (env.DETALLE) console.log(`    PHP ${a.slice(0, 3000)}\n    ERP ${b.slice(0, 3000)}`);
  } else {
    diferencias++;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const desde = Math.max(0, i - 300);
    console.log(
      `  DIFERENCIA ${nombre} (desde el carácter ${i})\n    PHP …${a.slice(desde, i + 700)}\n    ERP …${b.slice(desde, i + 700)}`,
    );
  }
};
/** {status, msg} de integros y {mensaje} / {error} de erp-node, a lo mismo. */
const resPhp = (r: Json) => ({ ok: Number(r.status) === 1, msg: r.msg });
const resErp = (r: Json) =>
  'error' in r ? { ok: false, msg: r.error } : { ok: true, msg: r.mensaje };

const BASE_LOG = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) m FROM llx_integros_periodo_bloqueo_log'))[0]!.m,
);
const BASE_NOTIF = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) m FROM llx_informes_notificacion'))[0]!.m,
);
const bitacora = (db: Db) =>
  q(
    db,
    `SELECT accion, fk_bloqueo, doc_ref, origen, detalle FROM llx_integros_periodo_bloqueo_log
      WHERE rowid > ? ORDER BY rowid`,
    [BASE_LOG],
  );
const constante = async (db: Db, nombre: string) =>
  (await q(db, 'SELECT value FROM llx_const WHERE name = ? AND entity = 1', [nombre]))[0]?.value ??
  null;

// ---------------------------------------------------------------- documentos tardíos
console.log('Documentos tardíos');
const areaPhp = (a: Json) => a;
const resumenErp = (r: Json) => ({
  meses: r.meses,
  mes_actual: r.mesActual,
  areas: (r.areas as Json[]).map((a) => ({
    clave: a.clave,
    label: a.etiqueta,
    historial: a.historial,
    promedio: a.promedio,
    sugerido: a.sugerido,
    umbral: a.umbral,
    umbral_configurado: a.umbralConfigurado,
    actual: a.actual,
    responsables: a.responsables,
  })),
});
for (const mes of ['2026-11', '2026-12', '2026-02', '']) {
  const p = php('getTardios', {}, mes ? { mes } : {});
  comparar(
    `resumen ${mes || '(mes anterior)'}`,
    { ...p, areas: (p.areas as Json[]).map(areaPhp) },
    resumenErp(await erp(() => tardios.resumen(mes || null))),
  );
}
/** Sin orden fijo entre documentos registrados a la misma hora: se ordenan igual en los dos. */
const ordenarDetalle = (filas: Json[]) =>
  [...filas].sort((a, b) =>
    `${String(b.registrado)}|${String(a.area)}|${String(a.tipo)}|${String(a.ref)}`.localeCompare(
      `${String(a.registrado)}|${String(b.area)}|${String(b.tipo)}|${String(b.ref)}`,
    ),
  );
for (const [mes, area] of [
  ['2026-11', ''],
  ['2026-11', 'compras'],
  ['2026-10', 'ventas'],
  ['2026-01', ''],
  ['2026-1', ''],
]) {
  const p = php('getTardiosDetalle', {}, { mes, area });
  const e = (await tardios.detalle(mes!, area || null)).map((f) => ({
    area: f.area,
    tipo: f.tipo,
    ref: f.ref,
    fecha: f.fecha,
    registrado: f.registrado,
    dias_despues: f.diasDespues,
  }));
  comparar(`detalle ${mes} ${area || 'todas'}`, ordenarDetalle(p), ordenarDetalle(e));
}
const configTardios = {
  umbrales: { ventas: 1, compras: '', tesoreria: '0' },
  responsables: { ventas: [1], compras: [1, 2] },
};
comparar(
  'guardar configuración',
  resPhp(php('postTardios', configTardios)),
  resErp(
    await erp(async () => {
      await tardios.guardar(admin, configTardios);
      return { mensaje: 'Configuración de documentos tardíos guardada.' };
    }),
  ),
);
for (const k of ['INTEGROS_BLOQUEO_TARDIOS_UMBRAL', 'INTEGROS_BLOQUEO_TARDIOS_RESPONSABLES']) {
  comparar(k, await constante(dbPhp, k), await constante(dbErpPool, k));
}
comparar(
  'umbral inválido',
  resPhp(php('postTardios', { umbrales: { nomina: -3 } })),
  resErp(await erp(() => tardios.guardar(admin, { umbrales: { nomina: -3 } }))),
);
comparar(
  'resumen con umbral configurado',
  php('getTardios', {}, { mes: '2026-11' }),
  resumenErp(await erp(() => tardios.resumen('2026-11'))),
);

// ---------------------------------------------------------------- simulación
console.log('Simulación del cierre');
const simErp = (r: Json) => {
  if ('error' in r) return { status: 0, msg: r.error };
  const cal = r.calendario as Json;
  return {
    status: 1,
    mes: r.mes,
    desde: r.desde,
    hasta: r.hasta,
    periodo: r.periodo,
    ya_cerrado: r.yaCerrado,
    totales: r.totales,
    revision: r.revision,
    casos: r.casos,
    tardios: resumenErp(r.tardios as Json),
    calendario: {
      auto_activo: cal.autoActivo,
      dia: cal.dia,
      aviso_dias: cal.avisoDias,
      fecha_aviso: cal.fechaAviso,
      fecha_cierre: cal.fechaCierre,
      reapertura_max_horas: cal.reaperturaMaxHoras,
      modo_sin_contabilizar: cal.modoSinContabilizar,
    },
    saldos_top: r.saldos_top ?? r.saldosTop,
  };
};
/**
 * Cuentas con el mismo movimiento: integros no fija el orden (ni cuál entra en el puesto 10);
 * erp-node desempata por cuenta. Se comparan los totales de movimiento.
 */
const sinEmpates = (r: Json) =>
  Array.isArray(r.saldos_top)
    ? {
        ...r,
        saldos_top: (r.saldos_top as Json[])
          .map((x) => Math.round((Number(x.debito) + Number(x.credito)) * 100))
          .sort((a, b) => b - a),
      }
    : r;
for (const mes of ['2026-11', '2026-10', '2026-12', '2026-13']) {
  comparar(
    `simular ${mes}`,
    sinEmpates(php('getSimular', {}, { mes })),
    sinEmpates(simErp(await erp(() => simulacion.simular(mes)))),
    mes === '2026-13' ? 'Corrige integros: aceptaba el mes 13 y simulaba enero de 1970' : undefined,
  );
}

// ---------------------------------------------------------------- listado de la DIAN
console.log('Listado de la DIAN');
const NIT = '999999999-1';
const encabezado = [
  'Tipo de documento',
  'CUFE/CUDE',
  'Folio',
  'Prefijo',
  'Divisa',
  'Fecha Emisión',
  'Fecha Recepción',
  'NIT Emisor',
  'Nombre Emisor',
  'NIT Receptor',
  'Nombre Receptor',
  'IVA',
  'Total',
  'Estado',
  'Grupo',
];
const fila = (
  cufe: string,
  prefijo: string,
  folio: string,
  fecha: string | number,
  nitEmisor: string,
  otros: { receptor?: string; estado?: string; grupo?: string; total?: number } = {},
) => [
  'Factura electrónica de Venta',
  cufe,
  folio,
  prefijo,
  'COP',
  fecha,
  '2026-11-20 10:15:00',
  nitEmisor,
  `Proveedor ${nitEmisor}`,
  otros.receptor ?? NIT,
  'Mercaboy',
  19,
  otros.total ?? 119.5,
  otros.estado ?? 'Aprobado',
  otros.grupo ?? 'Recibido',
];
const listado = (filas: unknown[][]) =>
  crearXlsx([
    {
      nombre: 'Documentos',
      filas: [['Listado de la DIAN'], [], encabezado, ...filas].map((f) => ({
        celdas: f.map((v) => ({ v: v as string | number })),
      })),
    },
  ]);
// Una compra con CUFE (en mayúscula, como lo pueden dejar los cargues de XML)
await ambas("UPDATE llx_facture_fourn_extrafields SET cufe = 'CUFE-79-ABC' WHERE fk_object = 79");
const primerArchivo = listado([
  fila('CUFE-79-ABC', 'X', '1', '2026-10-31', '1'),
  fila('cufe-81', 'FP-TEST-', '040', 46335, '800138188'),
  fila('cufe-falta', 'FE', '77', '05/11/2026', '901000111'),
  fila('cufe-rech', 'FE', '78', '2026-11-06', '901000111', { estado: 'Rechazado' }),
  fila('cufe-otra', 'FE', '79', '2026-11-06', '901000111', { receptor: '800-1' }),
  fila('cufe-emitido', 'FE', '80', '2026-11-06', '901000111', { grupo: 'Emitido' }),
  fila('cufe-sinfecha', 'FE', '81', 'ayer', '901000111'),
  fila('', 'FE', '82', '2026-11-06', '901000111'),
]);
const subir = async (nombre: string, datos: Buffer, etiqueta: string, esperada?: string) => {
  const p = php('postRadianCargar', { nombre, contenido: datos.toString('base64') });
  const e = await erp(() =>
    radian.cargar(admin, { originalname: nombre, buffer: datos, size: datos.length }),
  );
  comparar(
    etiqueta,
    { ...resPhp(p), desde: p.desde, hasta: p.hasta, nuevos: p.nuevos, omitidos: p.omitidos },
    { ...resErp(e), desde: e.desde, hasta: e.hasta, nuevos: e.nuevos, omitidos: e.omitidos },
    esperada,
  );
};
await subir('Listado.xlsx', primerArchivo, 'cargar el listado');
const { crearZip } = await import('../../libs/shared/src/archivos/zip.js');
await subir(
  'Listado.zip',
  crearZip([
    {
      nombre: 'Listado.xlsx',
      datos: listado([fila('cufe-falta', 'FE', '77', '2026-11-05', '901000111', { total: 5 })]),
    },
  ]),
  'volver a cargar dentro de un .zip',
);
await subir('a.csv', Buffer.from('x'), 'formato no admitido');
await subir('a.zip', crearZip([{ nombre: 'a.txt', datos: Buffer.from('x') }]), 'zip sin Excel');
await subir(
  'otra.xlsx',
  listado([fila('c1', 'FE', '1', '2026-11-06', '1', { receptor: '800-1' })]),
  'de otra empresa',
);
await subir(
  'otra.xlsx',
  listado([
    fila('c1', 'FE', '1', '2026-11-06', '1', { receptor: '800-1' }),
    fila('c2', 'FE', '2', '2026-11-06', '1', { receptor: '800-1' }),
    fila('c3', 'FE', '3', '2026-11-06', '1'),
  ]),
  'omitidos de otra empresa',
  'Corrige integros: los omitidos de otra empresa se cuentan por fila, no por NIT',
);
const radianTabla = (db: Db) =>
  q(
    db,
    `SELECT cufe, tipo_documento, prefijo, folio, divisa, fecha_emision, fecha_recepcion, nit_emisor,
            nombre_emisor, iva, total, estado_dian, nombre_archivo, fk_user_carga, revisado,
            motivo_revision, fk_user_revision
       FROM llx_integros_radian_documento ORDER BY cufe`,
  );
comparar('tabla del listado', await radianTabla(dbPhp), await radianTabla(dbErpPool));
const idDe = async (db: Db, cufe: string) =>
  Number(
    (await q(db, 'SELECT rowid FROM llx_integros_radian_documento WHERE cufe = ?', [cufe]))[0]
      ?.rowid,
  );
const marcar = async (cufe: string, cuerpo: Json, etiqueta: string) => {
  const p = php('postRadianMarcar', { ...cuerpo, id: await idDe(dbPhp, cufe) });
  const r = await erp(async () => radian.marcar(admin, await idDe(dbErpPool, cufe), cuerpo));
  comparar(etiqueta, resPhp(p), resErp(r));
};
await marcar('cufe-falta', { revisado: true, motivo: '' }, 'marcar sin motivo');
await marcar('cufe-falta', { revisado: true, motivo: ' Es de otra sede ' }, 'marcar revisado');
await marcar('cufe-81', { revisado: true, motivo: 'x' }, 'marcar una causada');
await marcar('cufe-81', { revisado: false }, 'quitar la marca');
comparar(
  'marcar uno que no existe',
  resPhp(php('postRadianMarcar', { id: 999999, revisado: true, motivo: 'x' })),
  resErp(await erp(() => radian.marcar(admin, 999999, { revisado: true, motivo: 'x' }))),
);
comparar(
  'tabla del listado después de marcar',
  await radianTabla(dbPhp),
  await radianTabla(dbErpPool),
);
for (const mes of ['2026-11', '2026-10', '2026-9']) {
  const p = php('getRadian', {}, { mes });
  const e = await erp(() => radian.resumenMes(mes));
  comparar(
    `resumen del mes ${mes}`,
    Number(p.status) === 1
      ? { mes: p.mes, total: p.total, resumen: p.resumen, filas: p.filas }
      : resPhp(p),
    'error' in e ? resErp(e) : e,
  );
}

// ---------------------------------------------------------------- acta y anexo
console.log('Acta y anexo');
const bloqueo = { modo: 'mes', desde: '2026-10', hasta: '2026-10', alcance: 'todo', grupos: [] };
const creadoPhp = php('postCrear', {
  modo: 'mes',
  fecha_desde: bloqueo.desde,
  fecha_hasta: bloqueo.hasta,
  alcance: 'todo',
  grupos: [],
  motivo: 'Cierre de octubre',
});
const creadoErp = await erp(() =>
  operacion.crear(admin, { ...bloqueo, motivo: 'Cierre de octubre' }),
);
comparar('bloquear octubre', resPhp(creadoPhp), resErp(creadoErp));
const idPhp = Number((creadoPhp.ids as number[] | undefined)?.[0]);
const idErp = Number((creadoErp.ids as number[] | undefined)?.[0]);
const hojas = (datos: Buffer, nombre: string) => {
  const ruta = join(carpeta, nombre);
  writeFileSync(ruta, datos);
  return correrPhp({ xlsx: ruta }) as Record<string, unknown[][]>;
};
const anexoPhp = php('getActaAnexo', {}, { id: idPhp });
const anexoErp = await actas.anexo(idErp);
comparar('nombre del anexo', anexoPhp.nombre, anexoErp.nombre);
const libroPhp = hojas(Buffer.from(String(anexoPhp.contenido), 'base64'), 'php.xlsx');
const libroErp = hojas(anexoErp.contenido, 'erp.xlsx');
for (const hoja of Object.keys(libroPhp))
  comparar(`anexo: ${hoja}`, libroPhp[hoja], libroErp[hoja]);
comparar('anexo: hojas', Object.keys(libroPhp), Object.keys(libroErp));
comparar(
  'anexo de un bloqueo que no existe',
  { error: php('getActaAnexo', {}, { id: 999999 }).msg },
  await erp(() => actas.anexo(999999)),
);

const actaPhp = php('getActa', {}, { id: idPhp });
const actaErp = await actas.acta(idErp);
comparar('nombre del acta', actaPhp.nombre, actaErp.nombre);
comparar(
  'las dos generan PDF',
  Buffer.from(String(actaPhp.contenido), 'base64').subarray(0, 5).toString(),
  actaErp.contenido.subarray(0, 5).toString(),
);
/** Texto del PDF de pdfkit: flujos deflate con cadenas hexadecimales en Windows-1252. */
const textoPdf = (pdf: Buffer) => {
  const partes: string[] = [];
  const s = pdf.toString('latin1');
  for (const m of s.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let flujo: string;
    try {
      flujo = inflateSync(Buffer.from(m[1] ?? '', 'latin1')).toString('latin1');
    } catch {
      continue;
    }
    for (const t of flujo.matchAll(/\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj/g)) {
      const hex = t[2] ?? [...(t[1] ?? '').matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]).join('');
      partes.push(Buffer.from(hex, 'hex').toString('latin1'));
    }
  }
  return partes.join(' ');
};
const texto = textoPdf(actaErp.contenido);
const foto = (
  await q(
    dbPhp,
    `SELECT f.total_debito, f.nb_movimientos FROM llx_integros_periodo_bloqueo b
       JOIN llx_integros_periodo_bloqueo_foto f ON f.rowid = b.fk_foto_vigente WHERE b.rowid = ?`,
    [idPhp],
  )
)[0]!;
const pesos = `$ ${Math.round(Number(foto.total_debito)).toLocaleString('de-DE')}`;
for (const esperado of [
  'octubre de 2026',
  'Libro completo',
  'Cierre de octubre',
  pesos,
  'Bloqueo',
]) {
  comparar(`acta de erp-node menciona «${esperado}»`, true, texto.includes(esperado));
}
if (env.DETALLE) console.log(`    TEXTO ${texto.slice(0, 1500)}`);

// ---------------------------------------------------------------- cierre automático
console.log('Cierre automático');
const hoy = new Date();
const diaHoy = hoy.getDate();
const fijar = (valores: Record<string, string>) =>
  Promise.all(
    Object.entries(valores).flatMap(([k, v]) =>
      [dbPhp, dbErpPool].map(async (db) => {
        await q(db, 'DELETE FROM llx_const WHERE name = ? AND entity = 1', [k]);
        await q(
          db,
          "INSERT INTO llx_const (name, entity, value, type, visible, note) VALUES (?, 1, ?, 'chaine', 0, '')",
          [k, v],
        );
      }),
    ),
  );
const notificaciones = (db: Db) =>
  q(
    db,
    `SELECT fk_user, titulo, mensaje, url, icono, color, hash_resultado, leida
       FROM llx_informes_notificacion WHERE rowid > ? ORDER BY fk_user, hash_resultado`,
    [BASE_NOTIF],
  );
const bloqueosNuevos = (db: Db, desde: number) =>
  q(
    db,
    `SELECT modo, fecha_desde, fecha_hasta, alcance, estado, motivo, fk_user_bloqueo, nb_movimientos,
            nb_documentos, hash_foto FROM llx_integros_periodo_bloqueo WHERE rowid > ? ORDER BY rowid`,
    [desde],
  );
const ultimoBloqueo = async (db: Db) =>
  Number((await q(db, 'SELECT COALESCE(MAX(rowid), 0) m FROM llx_integros_periodo_bloqueo'))[0]!.m);
const vuelta = async (etiqueta: string, esperada?: string) => {
  const antesPhp = await ultimoBloqueo(dbPhp);
  const antesErp = await ultimoBloqueo(dbErpPool);
  const p = correrPhp({ cron: 'cierreAutomatico' }) as Json;
  const e = await cierre.ejecutar();
  comparar(`${etiqueta}: salida`, { salida: p.salida, errores: p.codigo }, e);
  console.log(`             → ${e.salida.slice(0, 400)}`);
  comparar(`${etiqueta}: avisos`, await notificaciones(dbPhp), await notificaciones(dbErpPool));
  comparar(
    `${etiqueta}: bloqueos`,
    await bloqueosNuevos(dbPhp, antesPhp),
    await bloqueosNuevos(dbErpPool, antesErp),
    esperada,
  );
};
// Hoy es el día de cierre: noviembre tiene un borrador, así que no cierra y avisa qué falta; el
// mismo día avisa a los responsables de ventas y compras si tienen demasiados tardíos
await fijar({
  INTEGROS_BLOQUEO_AUTO_ACTIVO: '1',
  INTEGROS_BLOQUEO_AUTO_DIA: String(Math.min(diaHoy, 28)),
  INTEGROS_BLOQUEO_AUTO_AVISO_DIAS: '3',
  INTEGROS_BLOQUEO_AUTO_USUARIOS: '',
});
await vuelta('día de cierre con pendientes');
await vuelta('segunda vuelta del mismo día (no repite avisos)');
// Sin los borradores, cierra el mes anterior y avisa con los avisos del cierre
const mesAnterior = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
const iniAnterior = `${mesAnterior.getFullYear()}-${String(mesAnterior.getMonth() + 1).padStart(2, '0')}-01`;
for (const [factura, lineas] of [
  ['llx_facture', 'llx_facturedet'],
  ['llx_facture_fourn', 'llx_facture_fourn_det'],
]) {
  const borradores = `SELECT rowid FROM ${factura} WHERE fk_statut = 0 AND datef >= ? AND datef < DATE_ADD(?, INTERVAL 1 MONTH)`;
  await ambas(
    `DELETE FROM ${lineas} WHERE fk_facture${factura === 'llx_facture' ? '' : '_fourn'} IN (SELECT rowid FROM (${borradores}) b)`,
    [iniAnterior, iniAnterior],
  );
  await ambas(`DELETE FROM ${factura} WHERE rowid IN (SELECT rowid FROM (${borradores}) b)`, [
    iniAnterior,
    iniAnterior,
  ]);
}
await fijar({ INTEGROS_BLOQUEO_AUTO_USUARIOS: '1,2' });
await vuelta(
  'día de cierre sin pendientes',
  'Corrige integros: el bloqueo automático queda sin usuario (0), no con el del cron',
);
// Aviso previo: faltan 3 días para el cierre
const enTres = new Date(hoy.getFullYear(), hoy.getMonth(), diaHoy + 3);
if (enTres.getMonth() === hoy.getMonth() && enTres.getDate() <= 28) {
  await fijar({ INTEGROS_BLOQUEO_AUTO_DIA: String(enTres.getDate()) });
  await vuelta('aviso previo');
}
await fijar({ INTEGROS_BLOQUEO_AUTO_ACTIVO: '0' });
await vuelta('desactivado');
comparar(
  'bitácora',
  await bitacora(dbPhp),
  await bitacora(dbErpPool),
  'Corrige integros: en la carga del listado los omitidos de otra empresa se cuentan por fila',
);

await dbPhp.end();
await dbErpPool.end();
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
    env: mysqlEnv,
  });
}
rmSync(carpeta, { recursive: true, force: true });
console.log(diferencias === 0 ? '\nSin diferencias.' : `\n${diferencias} diferencia(s).`);
process.exit(diferencias === 0 ? 0 : 1);
