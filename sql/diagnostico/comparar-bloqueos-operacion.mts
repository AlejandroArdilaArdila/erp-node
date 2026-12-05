/**
 * Comparador de Bloqueos de periodos, etapa 2 (operación): integros (php/bloqueos-periodos-copia.php,
 * BloqueosConfApi y periodo_bloqueo_gestion.lib.php reales, una llamada por proceso) contra erp-node
 * (OperacionBloqueosService), cada uno en su COPIA de mercaboy con los asientos reales. Hace la
 * misma secuencia en las dos (vista previa, bloquear, pendientes, cruces, programar, cancelar,
 * ejecutar programados, reabrir, cambiar un asiento, verificar, saldos, documentos, rebloquear,
 * reaperturas vencidas, periodo 13) y compara las respuestas llevadas a los mismos campos y las
 * tablas de bloqueos (bloqueo, grupos, rangos, fotos con sus huellas, revisión guardada y bitácora).
 * Las horas no se comparan (integros las toma del reloj de PHP, erp-node de la base); los números
 * se comparan a 2 decimales. Las correcciones se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bloqueos-operacion.mts
 *   DETALLE=1 … muestra también el detalle de las diferencias esperadas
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
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { RevisionCierreRepositorio } =
  await import('../../libs/domain/src/contabilidad/revision-cierre.repositorio.js');
const { RevisionCierreService } =
  await import('../../libs/domain/src/contabilidad/revision-cierre.service.js');
const { OperacionBloqueosService } =
  await import('../../libs/domain/src/contabilidad/operacion-bloqueos.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_bloqueos_op_php';
const COPIA_ERP = 'mercaboy_prueba_bloqueos_op_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `bloqueos-op-${process.pid}.sql`);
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
// MySQL 9 ya no trae MD5(), y sin ella integros no puede tomar la foto. En la copia de integros se
// define una función MD5 con la huella que usa erp-node (LEFT(SHA2(…, 256), 32)) para poder comparar.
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
type Filas = Array<Record<string, unknown>>;
type Db = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const q = async (db: Db, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];
const ambas = async (s: string, p: unknown[] = []) => {
  await q(dbPhp, s, p);
  await q(dbErpPool, s, p);
};

// ---------------------------------------------------------------- llamadas
type Json = Record<string, unknown>;
const correrPhp = (operacion: unknown): unknown => {
  const r = spawnSync('php83', ['sql/diagnostico/php/bloqueos-periodos-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, OPERACION: JSON.stringify(operacion) },
    maxBuffer: 256 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null');
};
const php = (metodo: string, cuerpo: unknown = {}, get: Json = {}) =>
  correrPhp({ metodo, cuerpo, get }) as Json & Json[];
const phpFn = (funcion: string) => correrPhp({ funcion, args: [] });

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const repo = new BloqueosPeriodosRepositorio(dbErp);
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: '',
} as never);
const servicio = new OperacionBloqueosService(
  repo,
  new RevisionCierreService(new RevisionCierreRepositorio(dbErp), repo, constantes),
  constantes,
  new TransaccionesLegado(dbErp, dbErpPool as never),
  new Reloj(),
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
 * Productos con inventario negativo con la misma cantidad: integros no fija el orden (MySQL lo
 * deja indefinido); erp-node desempata por producto y bodega. Se comparan en ese orden.
 */
const ordenarEmpates = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(ordenarEmpates);
  if (v && typeof v === 'object') {
    const o = Object.fromEntries(
      Object.entries(v as Json).map(([k, x]) => [k, ordenarEmpates(x)]),
    ) as Json;
    if (o.codigo === 'inventario_negativo' && Array.isArray(o.filas)) {
      // Con más de 200 el corte cae entre empates: cada uno muestra productos distintos con la
      // misma cantidad. Se comparan solo las cantidades.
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

/** Respuesta de una acción: aceptada con su mensaje, o rechazada con el motivo. */
const accionPhp = (r: Json) => ({
  ok: Number(r.status) === 1,
  msg: r.msg,
  ...(r.ids ? { ids: r.ids } : {}),
});
const accionErp = (r: Json) =>
  'error' in r
    ? { ok: false, msg: r.error }
    : { ok: true, msg: r.mensaje, ...(r.ids ? { ids: r.ids } : {}) };

const filaDif = (o: Json) => ({
  doc_type: o.docType,
  tipo: o.tipo,
  piece_num: o.numero,
  doc_ref: o.ref,
  debito_antes: o.debitoAntes,
  credito_antes: o.creditoAntes,
  debito_despues: o.debitoDespues,
  credito_despues: o.creditoDespues,
});
const difErp = (d: unknown) => {
  if (!d) return null;
  const x = d as Record<string, Json[]>;
  return {
    cambiados: x.cambiados!.map(filaDif),
    nuevos: x.nuevos!.map(filaDif),
    eliminados: x.eliminados!.map(filaDif),
  };
};

// ---------------------------------------------------------------- estado de las tablas
const BASE = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) m FROM llx_integros_periodo_bloqueo'))[0]!.m,
);
const BASE_LOG = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) m FROM llx_integros_periodo_bloqueo_log'))[0]!.m,
);
const estado = async (db: Db) => {
  const bloqueos = await q(
    db,
    `SELECT rowid, modo, fecha_desde, fecha_hasta, alcance, estado, motivo, fk_user_bloqueo,
            fk_user_reapertura, motivo_reapertura, fk_foto_vigente, total_debito, total_credito,
            nb_movimientos, nb_documentos, hash_foto, verificacion_estado,
            reapertura_vence IS NOT NULL AS con_vencimiento, fecha_programada IS NOT NULL AS programada,
            revision_json
       FROM llx_integros_periodo_bloqueo WHERE rowid > ? ORDER BY rowid`,
    [BASE],
  );
  return {
    bloqueos: bloqueos.map((b) => ({
      ...b,
      revision_json: b.revision_json
        ? (JSON.parse(String(b.revision_json)) as Json).revision
        : null,
    })),
    grupos: await q(
      db,
      'SELECT fk_bloqueo, grupo FROM llx_integros_periodo_bloqueo_grupo WHERE fk_bloqueo > ? ORDER BY rowid',
      [BASE],
    ),
    rangos: await q(
      db,
      'SELECT entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type FROM llx_integros_periodo_bloqueo_rango WHERE fk_bloqueo > ? ORDER BY fk_bloqueo, doc_type',
      [BASE],
    ),
    fotos: await q(
      db,
      `SELECT rowid, fk_bloqueo, fk_user, motivo, total_debito, total_credito, nb_movimientos,
              nb_documentos, hash FROM llx_integros_periodo_bloqueo_foto ORDER BY rowid`,
    ),
    documentosFoto: await q(
      db,
      `SELECT /*+ SET_VAR(group_concat_max_len = 67108864) */ fk_foto, COUNT(*) n, SUM(nb_mov) mov, ROUND(SUM(debito), 2) d, ROUND(SUM(credito), 2) c,
              SHA2(GROUP_CONCAT(CONCAT_WS('|', doc_type, piece_num, IFNULL(doc_ref, ''), ROUND(debito, 2),
                  ROUND(credito, 2), nb_mov, hash) ORDER BY doc_type, piece_num SEPARATOR ';'), 256) huella
         FROM llx_integros_periodo_bloqueo_foto_doc GROUP BY fk_foto ORDER BY fk_foto`,
    ),
    saldosFoto: await q(
      db,
      `SELECT /*+ SET_VAR(group_concat_max_len = 67108864) */ fk_foto, COUNT(*) n, SUM(nb_mov) mov,
              SHA2(GROUP_CONCAT(CONCAT_WS('|', numero_compte, IFNULL(fk_tercero, ''), IFNULL(fk_centro_costos, ''),
                  ROUND(debito, 2), ROUND(credito, 2), nb_mov)
                  ORDER BY numero_compte, fk_tercero, fk_centro_costos SEPARATOR ';'), 256) huella
         FROM llx_integros_periodo_bloqueo_foto_saldo GROUP BY fk_foto ORDER BY fk_foto`,
    ),
    // fk_user no se compara: integros anota al usuario del cron; erp-node, sin usuario
    bitacora: await q(
      db,
      'SELECT fk_bloqueo, accion, origen, detalle FROM llx_integros_periodo_bloqueo_log WHERE rowid > ? ORDER BY rowid',
      [BASE_LOG],
    ),
  };
};
const compararEstado = async (nombre: string, esperada?: string) =>
  comparar(`  tablas tras ${nombre}`, await estado(dbPhp), await estado(dbErpPool), esperada);

/** Id del último bloqueo creado (igual en las dos copias si la secuencia va igual). */
const ultimo = async () =>
  Number((await q(dbPhp, 'SELECT MAX(rowid) m FROM llx_integros_periodo_bloqueo'))[0]!.m);

// ---------------------------------------------------------------- vista previa
console.log('Vista previa');
const PREVIAS: Array<{ nombre: string; cuerpo: Json; esperada?: string }> = [
  {
    nombre: 'mes 2026-01, libro completo',
    cuerpo: { modo: 'mes', desde: '2026-01', hasta: '2026-01' },
  },
  {
    nombre: 'mes 2026-11, ventas',
    cuerpo: {
      modo: 'mes',
      desde: '2026-11',
      hasta: '2026-11',
      alcance: 'grupos',
      grupos: ['ventas'],
    },
  },
  {
    nombre: 'rango oct-dic, compras y tesorería',
    cuerpo: {
      modo: 'rango',
      desde: '2026-10-01',
      hasta: '2026-12-31',
      alcance: 'grupos',
      grupos: ['compras', 'tesoreria'],
    },
  },
  { nombre: 'hasta 2026-02-28', cuerpo: { modo: 'hasta_fecha', hasta: '2026-02-28' } },
  { nombre: 'diciembre (mes actual)', cuerpo: { modo: 'mes', desde: '2026-12', hasta: '2026-12' } },
  { nombre: 'periodo 13 de 2026', cuerpo: { modo: 'periodo13', hasta: '2026-12-31' } },
  {
    nombre: 'fechas al revés',
    cuerpo: { modo: 'rango', desde: '2026-02-10', hasta: '2026-02-01' },
  },
  {
    nombre: 'grupo inexistente',
    cuerpo: { modo: 'mes', desde: '2026-01', hasta: '2026-01', alcance: 'grupos', grupos: ['x'] },
    esperada: 'integros revisa un alcance vacío; erp-node pide elegir un grupo',
  },
];
for (const p of PREVIAS) {
  const c = p.cuerpo;
  const rp = php('postPreview', {
    modo: c.modo,
    fecha_desde: c.desde,
    fecha_hasta: c.hasta,
    alcance: c.alcance,
    grupos: c.grupos,
  });
  const re = await erp(() => servicio.previsualizar(c));
  const vp =
    Number(rp.status) === 1
      ? { desde: rp.desde, hasta: rp.hasta, totales: rp.totales, revision: rp.revision }
      : { error: rp.msg };
  const ve =
    'error' in re
      ? { error: re.error }
      : { desde: re.desde, hasta: re.hasta, totales: re.totales, revision: re.revision };
  comparar(`vista previa: ${p.nombre}`, vp, ve, p.esperada);
}

// ---------------------------------------------------------------- operaciones
console.log('Operaciones');
interface Op {
  nombre: string;
  php: () => unknown;
  erp: () => Promise<unknown>;
  esperada?: string;
  /** Se ejecuta en las dos copias antes de la operación. */
  antes?: () => Promise<void>;
}
const crearPhp = (c: Json) =>
  accionPhp(
    php('postCrear', {
      modo: c.modo,
      fecha_desde: c.desde,
      fecha_hasta: c.hasta,
      alcance: c.alcance,
      grupos: c.grupos,
      motivo: c.motivo,
      fecha_programada: c.programada,
    }),
  );
const crearErp = async (c: Json) => accionErp(await erp(() => servicio.crear(admin, c)));
let idEnero = 0;
let idFebrero = 0;
let idProgramado = 0;
const OPS: Op[] = [
  {
    nombre: 'bloquear enero y febrero (uno por mes)',
    php: () =>
      crearPhp({ modo: 'mes', desde: '2026-01', hasta: '2026-02', motivo: 'Cierre ene-feb' }),
    erp: () =>
      crearErp({ modo: 'mes', desde: '2026-01', hasta: '2026-02', motivo: 'Cierre ene-feb' }),
  },
  {
    nombre: 'bloquear noviembre con una factura en borrador',
    php: () => crearPhp({ modo: 'mes', desde: '2026-11', hasta: '2026-11', motivo: 'Nov' }),
    erp: () => crearErp({ modo: 'mes', desde: '2026-11', hasta: '2026-11', motivo: 'Nov' }),
  },
  {
    nombre: 'bloquear nómina del 15 al 20 de enero (se cruza)',
    php: () =>
      crearPhp({
        modo: 'rango',
        desde: '2026-01-15',
        hasta: '2026-01-20',
        alcance: 'grupos',
        grupos: ['nomina'],
        motivo: 'x',
      }),
    erp: () =>
      crearErp({
        modo: 'rango',
        desde: '2026-01-15',
        hasta: '2026-01-20',
        alcance: 'grupos',
        grupos: ['nomina'],
        motivo: 'x',
      }),
  },
  {
    nombre: 'sin motivo',
    php: () => crearPhp({ modo: 'mes', desde: '2026-10', hasta: '2026-10', motivo: ' ' }),
    erp: () => crearErp({ modo: 'mes', desde: '2026-10', hasta: '2026-10', motivo: ' ' }),
  },
  {
    nombre: 'programar compras de octubre para el 31/12 06:00',
    php: () =>
      crearPhp({
        modo: 'mes',
        desde: '2026-10',
        hasta: '2026-10',
        alcance: 'grupos',
        grupos: ['compras'],
        motivo: 'Compras de octubre',
        programada: '2026-12-31T06:00',
      }),
    erp: () =>
      crearErp({
        modo: 'mes',
        desde: '2026-10',
        hasta: '2026-10',
        alcance: 'grupos',
        grupos: ['compras'],
        motivo: 'Compras de octubre',
        programada: '2026-12-31T06:00',
      }),
  },
  {
    nombre: 'programar otra vez octubre (se cruza con el programado)',
    php: () =>
      crearPhp({
        modo: 'mes',
        desde: '2026-10',
        hasta: '2026-10',
        motivo: 'x',
        programada: '2026-12-31T07:00',
      }),
    erp: () =>
      crearErp({
        modo: 'mes',
        desde: '2026-10',
        hasta: '2026-10',
        motivo: 'x',
        programada: '2026-12-31T07:00',
      }),
  },
  {
    nombre: 'cancelar el programado',
    antes: async () => {
      idProgramado = await ultimo();
    },
    php: () => accionPhp(php('postCancelarProgramado', { id: idProgramado, motivo: 'Ya no' })),
    erp: async () =>
      accionErp(
        await erp(() => servicio.cancelarProgramado(admin, idProgramado, { motivo: 'Ya no' })),
      ),
  },
  {
    nombre: 'cancelar otra vez',
    php: () => accionPhp(php('postCancelarProgramado', { id: idProgramado })),
    erp: async () =>
      accionErp(await erp(() => servicio.cancelarProgramado(admin, idProgramado, {}))),
  },
  {
    nombre: 'programar compras de octubre y ejecutar programados vencidos',
    php: () => {
      crearPhp({
        modo: 'mes',
        desde: '2026-10',
        hasta: '2026-10',
        alcance: 'grupos',
        grupos: ['compras'],
        motivo: 'Compras de octubre',
        programada: '2026-12-31T06:00',
      });
      return null;
    },
    erp: async () => {
      await crearErp({
        modo: 'mes',
        desde: '2026-10',
        hasta: '2026-10',
        alcance: 'grupos',
        grupos: ['compras'],
        motivo: 'Compras de octubre',
        programada: '2026-12-31T06:00',
      });
      return null;
    },
  },
  {
    nombre: 'ejecutar programados (la hora ya llegó)',
    antes: () =>
      ambas(
        'UPDATE llx_integros_periodo_bloqueo SET fecha_programada = NOW() - INTERVAL 1 MINUTE WHERE estado = 2',
      ),
    php: () => phpFn('integrosPeriodoEjecutarProgramados'),
    erp: () => servicio.ejecutarProgramados(),
  },
  {
    nombre: 'reabrir enero: 9 horas (más del máximo)',
    antes: async () => {
      idEnero = Number(
        (
          await q(
            dbPhp,
            "SELECT rowid FROM llx_integros_periodo_bloqueo WHERE rowid > ? AND fecha_desde = '2026-01-01'",
            [BASE],
          )
        )[0]!.rowid,
      );
      idFebrero = idEnero + 1;
    },
    php: () => accionPhp(php('postReabrir', { id: idEnero, motivo: 'Ajuste', horas: 9 })),
    erp: async () =>
      accionErp(await erp(() => servicio.reabrir(admin, idEnero, { motivo: 'Ajuste', horas: 9 }))),
  },
  {
    nombre: 'reabrir enero sin motivo',
    php: () => accionPhp(php('postReabrir', { id: idEnero, motivo: '', horas: 1 })),
    erp: async () =>
      accionErp(await erp(() => servicio.reabrir(admin, idEnero, { motivo: '', horas: 1 }))),
  },
  {
    nombre: 'reabrir enero media hora',
    php: () =>
      accionPhp(php('postReabrir', { id: idEnero, motivo: 'Corregir nómina', horas: 0.5 })),
    erp: async () =>
      accionErp(
        await erp(() =>
          servicio.reabrir(admin, idEnero, { motivo: 'Corregir nómina', horas: 0.5 }),
        ),
      ),
  },
  {
    nombre: 'verificar enero reabierto tras cambiar un asiento',
    antes: () =>
      ambas(
        `UPDATE llx_integros_accounting_bookkeeping SET fk_centro_costos = 987654
          WHERE rowid = (SELECT r FROM (SELECT MIN(rowid) r FROM llx_integros_accounting_bookkeeping
                                         WHERE doc_date BETWEEN '2026-01-01' AND '2026-01-31') x)`,
      ),
    php: () => {
      const r = php('postVerificar', { id: idEnero });
      return { igual: r.igual, diferencias: r.diferencias };
    },
    erp: async () => {
      const r = await erp(() => servicio.verificar(admin, idEnero));
      return { igual: r.igual, diferencias: difErp(r.diferencias) };
    },
  },
  {
    nombre: 'documentos de enero frente a la foto',
    php: () => php('getDocumentos', {}, { id: idEnero }),
    erp: async () =>
      ((await servicio.documentos(idEnero)) as unknown as Json[]).map((o) => ({
        ...filaDif(o),
        cambio: o.cambio,
      })),
  },
  {
    nombre: 'saldos de enero frente a la foto',
    php: () => php('getSaldos', {}, { id: idEnero }),
    erp: async () =>
      (await servicio.saldos(idEnero)).map((o) => ({
        numero_compte: o.cuenta,
        debito_foto: o.debitoFoto,
        credito_foto: o.creditoFoto,
        debito_actual: o.debitoActual,
        credito_actual: o.creditoActual,
        diferencia: o.diferencia,
      })),
  },
  {
    nombre: 'rebloquear enero a mano',
    php: () => {
      const r = php('postRebloquear', { id: idEnero });
      return { ...accionPhp(r), diferencias: r.diferencias };
    },
    erp: async () => {
      const r = await erp(() => servicio.rebloquear(admin, idEnero));
      return { ...accionErp(r), diferencias: difErp(r.diferencias) };
    },
  },
  {
    nombre: 'rebloquear enero otra vez',
    php: () => accionPhp(php('postRebloquear', { id: idEnero })),
    erp: async () => accionErp(await erp(() => servicio.rebloquear(admin, idEnero))),
  },
  {
    nombre: 'reabrir febrero 1 h y rebloquear vencidos',
    antes: async () => {
      php('postReabrir', { id: idFebrero, motivo: 'Revisar egresos', horas: 1 });
      await servicio.reabrir(admin, idFebrero, { motivo: 'Revisar egresos', horas: 1 });
      await ambas(
        'UPDATE llx_integros_periodo_bloqueo SET reapertura_vence = NOW() - INTERVAL 1 MINUTE WHERE estado = 0',
      );
    },
    php: () => phpFn('integrosPeriodoRebloquearVencidos'),
    erp: () => servicio.rebloquearVencidos(),
  },
  {
    nombre: 'verificar todos',
    php: () => phpFn('integrosPeriodoVerificarTodos'),
    erp: () => servicio.verificarTodos(),
  },
  {
    nombre: 'cerrar el periodo 13 de 2026 (faltan meses y la nota)',
    php: () => {
      const r = php('postCrear', {
        modo: 'periodo13',
        fecha_hasta: '2026-12-31',
        motivo: 'Cierre anual',
      });
      return { ...accionPhp(r), revision: r.revision };
    },
    erp: async () => {
      const r = await erp(() =>
        servicio.crear(admin, { modo: 'periodo13', hasta: '2026-12-31', motivo: 'Cierre anual' }),
      );
      return { ...accionErp(r), revision: r.revision };
    },
  },
];

for (const op of OPS) {
  await op.antes?.();
  const p = op.php();
  const e = await op.erp();
  comparar(op.nombre, p, e, op.esperada);
  const r = p as Json | null;
  if (r && typeof r === 'object' && 'msg' in r)
    console.log(`             → ${String(r.msg).slice(0, 160)}`);
  await compararEstado(op.nombre);
}

// Hora programada: integros guarda la hora escrita (local) tal cual; erp-node, en el reloj de la base
const horaProgramada = async (db: Db) =>
  (
    await q(db, 'SELECT fecha_programada FROM llx_integros_periodo_bloqueo WHERE rowid = ?', [
      idProgramado,
    ])
  )[0]?.fecha_programada;
comparar(
  'hora programada guardada',
  await horaProgramada(dbPhp),
  await horaProgramada(dbErpPool),
  'Corrige integros: la hora local se guarda en el reloj de la base (UTC), no 5 h antes',
);

await dbPhp.end();
await dbErpPool.end();
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${copia}`], {
    env: mysqlEnv,
  });
}
console.log(diferencias === 0 ? '\nSin diferencias.' : `\n${diferencias} diferencia(s).`);
process.exit(diferencias === 0 ? 0 : 1);
