/**
 * Comparador de las retenciones de tarjetas (retenciones fase 2c-2): integros
 * (php/tarjetas-copia.php con class/api_retencionestarjetas.class.php) contra erp-node
 * (RetencionesTarjetasService), cada uno en su COPIA de mercaboy, con los mismos pasos en el mismo
 * orden. erp-node corre con el usuario MySQL limitado (permisos de producción más
 * sql/2026-12-07_retenciones-tarjetas.sql).
 *
 *   1. Enciende INTEGROS_RET_TARJETAS y crea la red (abona en un banco conciliable; la cuenta
 *      puente la comparten dos bancos y se elige uno): compara la fila de la red.
 *   2. Lee la liquidación (CSV): columnas y mapeo sugerido.
 *   3. Revisa: filas, notas por día y totales.
 *   4. Genera: compara el cargue, las notas (cabecera y líneas), su asiento, sus movimientos de
 *      banco y el mapeo guardado en la red.
 *   5. La misma liquidación otra vez: los dos la ven repetida y sin forzar la rechazan (409).
 *   6. Guarda una pendiente (PDF) y compara el cargue y el historial del año.
 *   7. Anula la liquidación: notas anuladas, sin asiento ni banco, cargue anulado.
 *   8. Elimina la red: con cargues queda inactiva.
 *
 * Diferencia esperada (corrección de erp-node, no se prueba aquí): una diferencia de redondeo de
 * hasta $1 entre bruto − descuentos y el neto va a la comisión (integros dejaba la nota
 * descuadrada).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tarjetas.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { NotasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/notas-contables.repositorio.js');
const { NotasContablesService } =
  await import('../../libs/domain/src/contabilidad/notas-contables.service.js');
const { NotasGeneradasService } =
  await import('../../libs/domain/src/contabilidad/notas-generadas.service.js');
const { RetencionesRecibidasRepositorio } =
  await import('../../libs/domain/src/contabilidad/retenciones-recibidas.repositorio.js');
const { RetencionesTarjetasRepositorio } =
  await import('../../libs/domain/src/contabilidad/retenciones-tarjetas.repositorio.js');
const { RetencionesTarjetasService } =
  await import('../../libs/domain/src/contabilidad/retenciones-tarjetas.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tarjetas_php';
const COPIA_ERP = 'mercaboy_prueba_tarjetas_erp';
const DOCS_PHP = join(tmpdir(), 'documentos-prueba-tarjetas-php');
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-tarjetas-erp');
const ARCHIVOS = join(tmpdir(), 'archivos-prueba-tarjetas');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS_PHP, DOCS_ERP, ARCHIVOS]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

let limitadoCreado: { usuario: string } | null = null;
process.on('exit', () => {
  for (const c of [COPIA_PHP, COPIA_ERP]) {
    try {
      execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${c}`], {
        env: mysqlEnv,
      });
    } catch {
      console.error(`No se pudo borrar ${c}: bórrela a mano.`);
    }
  }
  if (limitadoCreado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitadoCreado.usuario);
  for (const d of [DOCS_PHP, DOCS_ERP, ARCHIVOS]) rmSync(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------- copias idénticas
const volcado = join(tmpdir(), `tarjetas-cmp-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const c of [COPIA_PHP, COPIA_ERP]) {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${c}; CREATE DATABASE ${c} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${c} < ${volcado}`], { env: mysqlEnv });
}
rmSync(volcado);

const pool = (database: string, usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: usuario,
    password: clave,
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
const dbErpRoot = pool(COPIA_ERP);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, [
  'sql/2026-12-06_contabilidad-parametrizacion.sql',
  'sql/2026-12-07_retenciones-tarjetas.sql',
]);
limitadoCreado = limitado;
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const reloj = new Reloj();
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS_ERP : env[k]),
} as never);
const periodos = new PeriodosCerradosService(
  new BloqueosPeriodosRepositorio(dbErp),
  constantes,
  transacciones,
);
const notasRepo = new NotasContablesRepositorio(dbErp);
const notas = new NotasContablesService(notasRepo, periodos, constantes, transacciones, reloj);
const generadas = new NotasGeneradasService(notasRepo, notas, periodos, constantes, reloj);
const tarjetas = new RetencionesTarjetasService(
  new RetencionesTarjetasRepositorio(dbErp),
  new RetencionesRecibidasRepositorio(dbErp),
  notasRepo,
  notas,
  generadas,
  periodos,
  new DocumentosService(new DocumentosRepositorio(dbErp), transacciones, constantes, config, reloj),
  constantes,
  transacciones,
  reloj,
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;

// ---------------------------------------------------------------- datos de la copia
const uno = async (s: string, p: unknown[] = []) => (await q(dbPhp, s, p))[0];
const compartida = (
  await uno(
    `SELECT TRIM(account_number) AS cuenta FROM llx_bank_account
   WHERE rappro = 1 AND clos = 0 AND TRIM(COALESCE(account_number, '')) <> ''
   GROUP BY TRIM(account_number) HAVING COUNT(*) > 1 ORDER BY cuenta LIMIT 1`,
  )
)?.cuenta as string | undefined;
if (!compartida)
  throw new Error('La copia no tiene una cuenta contable compartida por dos bancos.');
const bancoPuente = Number(
  (
    await uno(
      `SELECT rowid FROM llx_bank_account WHERE rappro = 1 AND clos = 0 AND TRIM(account_number) = ?
     ORDER BY rowid LIMIT 1`,
      [compartida],
    )
  )?.rowid,
);
const abono = (await uno(
  `SELECT TRIM(account_number) AS cuenta, MIN(rowid) AS id FROM llx_bank_account
   WHERE rappro = 1 AND clos = 0 AND TRIM(COALESCE(account_number, '')) <> ''
   GROUP BY TRIM(account_number) HAVING COUNT(*) = 1 ORDER BY cuenta LIMIT 1`,
)) as { cuenta: string; id: string };
const auxiliar = async (prefijo: string, excluir: string[] = []) =>
  (
    await uno(
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.estado = 1 AND c.codigo LIKE ?
     AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.codigo LIKE CONCAT(c.codigo, '_%'))
     AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = c.codigo)
     AND NOT EXISTS (SELECT 1 FROM llx_bank_account b WHERE TRIM(b.account_number) = c.codigo)
     ${excluir.length ? `AND c.codigo NOT IN (${excluir.map(() => '?').join(',')})` : ''}
     ORDER BY c.codigo LIMIT 1`,
      [`${prefijo}%`, ...excluir],
    )
  )?.codigo as string;
const comision = await auxiliar('5305');
const retefuente = await auxiliar('1355');
const reteica = await auxiliar('1355', [retefuente]);
const tercero = Number(
  (await uno('SELECT rowid FROM llx_societe WHERE status = 1 ORDER BY rowid LIMIT 1'))?.rowid,
);
console.log(
  `Puente ${compartida} (banco ${bancoPuente}), abono ${abono.cuenta} (${abono.id}), comisión ${comision}, retefuente ${retefuente}, reteica ${reteica}, tercero ${tercero}`,
);

// ---------------------------------------------------------------- archivos
const CSV = [
  'Liquidación de abonos;;;;;;;',
  'Fecha;Valor compra;Comisión;Rete fuente;ReteICA;Neto abonado;Autorización;Terminal',
  '2026-12-01;100000;2000;1500;414;96086;A1;T1',
  '2026-12-01;50000,50;1000,01;750;207,20;48043,29;A2;T1',
  '03/12/2026;80000;1600;1200;331;76869;A3;T2',
  'ayer;1000;10;0;0;990;A4;T2',
  'Total;230000,50;;;;;;',
].join('\n');
const rutaCsv = join(ARCHIVOS, 'liquidacion diciembre.csv');
writeFileSync(rutaCsv, CSV, 'latin1');
const rutaPdf = join(ARCHIVOS, 'liquidacion noviembre.pdf');
writeFileSync(rutaPdf, '%PDF-1.4\n%prueba\n');
const subido = (ruta: string) => {
  const buffer = readFileSync(ruta);
  const nombre = ruta.split('/').pop() ?? '';
  return {
    originalname: Buffer.from(nombre, 'utf8').toString('latin1'),
    buffer,
    size: buffer.length,
  };
};

function php(entrada: Record<string, unknown>): {
  ok: boolean;
  r?: unknown;
  codigo?: number;
  error?: string;
} {
  const r = spawnSync('php83', ['sql/diagnostico/php/tarjetas-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      DOCUMENTOS: DOCS_PHP,
      ENTRADA: JSON.stringify({ usuario: 1, ...entrada }),
    },
    encoding: 'utf8',
  });
  const linea = r.stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(linea) as { ok: boolean; r?: unknown; codigo?: number; error?: string };
  } catch {
    throw new Error(`integros no respondió JSON: ${r.stdout.slice(-400)} ${r.stderr.slice(-400)}`);
  }
}
const erp = async <T,>(f: () => Promise<T>) => {
  try {
    return { ok: true as const, r: await f() };
  } catch (e) {
    const x = e as { status?: number; response?: { error?: string } };
    return { ok: false as const, codigo: x.status, error: x.response?.error ?? String(e) };
  }
};

let fallas = 0;
const igual = (nombre: string, a: unknown, b: unknown) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    console.log(`✓ ${nombre}`);
  } else {
    fallas++;
    console.log(`✗ ${nombre}\n   integros: ${ja}\n   erp-node: ${jb}`);
  }
};
const num = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100;
const MONTOS = [
  'bruto',
  'comision',
  'iva_comision',
  'retefuente',
  'reteiva',
  'reteica',
  'iva_ventas',
  'neto',
];
const montos = (o: Record<string, unknown>) =>
  Object.fromEntries(MONTOS.map((k) => [k, num(o[k])]));

// Estado de la base de cada lado.
const redDb = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT nombre, fk_soc, cuenta_puente, cuenta_banco, fk_bank_banco, fk_bank_puente,
              cuenta_comision, cuenta_iva_comision, cuenta_retefuente, cuenta_reteiva,
              cuenta_reteica, fk_ciudad_ica, agrupar, mapeo, activo
         FROM llx_integros_ret_tarjeta_red ORDER BY rowid`,
    )
  ).map((r) => ({
    ...r,
    // El orden de las claves no importa (el mapeo se busca por texto).
    mapeo: r.mapeo
      ? Object.fromEntries(
          Object.entries(JSON.parse(String(r.mapeo)) as Record<string, string>).sort(),
        )
      : null,
  }));
const carguesDb = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT archivo, fecha_desde, fecha_hasta, filas, bruto, comision, iva_comision, retefuente,
              reteiva, reteica, neto, estado, nota, fk_user, notas
         FROM llx_integros_ret_tarjeta_cargue ORDER BY rowid`,
    )
  ).map((c) => ({ ...c, ...montos(c), notas: c.notas ? 'sí' : null }));
const notasDb = async (db: Pool, ids: number[]) => {
  if (ids.length === 0) return [];
  const cab = await q(
    db,
    `SELECT rowid, ref, DATE(fecha_recibido) AS fecha, observacion, estado, tipo_nota
       FROM llx_integros_notas_contables WHERE rowid IN (?) ORDER BY rowid`,
    [ids],
  );
  const out = [];
  for (const n of cab) {
    const lineas = await q(
      db,
      `SELECT fk_soc, tipo_tercero, fk_cuenta_contable, detalle, descripcion, base, debito, credito,
              fk_bank_account
         FROM llx_integros_nota_contable_movimientos WHERE fk_nota_contable = ? ORDER BY rowid`,
      [n.rowid],
    );
    const asiento = await q(
      db,
      `SELECT numero_compte, fk_tercero, detalle, CAST(debit AS DECIMAL(24,2)) AS debit,
              CAST(credit AS DECIMAL(24,2)) AS credit, DATE(doc_date) AS fecha, doc_ref
         FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'nota_contable' AND fk_doc = ?
        ORDER BY numero_compte, debit, credit`,
      [n.rowid],
    );
    const banco = await q(
      db,
      `SELECT CAST(b.amount AS DECIMAL(24,2)) AS amount, b.label, b.num_chq, b.fk_account,
              DATE(b.dateo) AS dateo, b.fk_type
         FROM llx_bank b WHERE b.rowid IN (SELECT fk_bank FROM llx_bank_url
           WHERE type = 'nota_contable' AND url_id = ?)
        ORDER BY b.fk_account, b.amount`,
      [n.rowid],
    );
    const { rowid: _r, ...resto } = n;
    out.push({
      ...resto,
      lineas: lineas.map((l) => ({
        ...l,
        base: num(l.base),
        debito: num(l.debito),
        credito: num(l.credito),
      })),
      asiento,
      banco,
    });
  }
  return out;
};
const idsNotas = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT notas FROM llx_integros_ret_tarjeta_cargue WHERE estado <> 'pendiente' ORDER BY rowid`,
    )
  )
    .flatMap((c) => String(c.notas ?? '').split(','))
    .map(Number)
    .filter((x) => x > 0);

try {
  // 1. Interruptor y red
  await q(
    dbPhp,
    `INSERT INTO llx_const (name, entity, value, type, visible, note) VALUES ('INTEGROS_RET_TARJETAS', 1, '1', 'chaine', 0, '')`,
  );
  await transacciones.ejecutar((tx) => constantes.guardar(tx, 'INTEGROS_RET_TARJETAS', '1', 1));
  const red = {
    nombre: 'Red de prueba',
    fk_soc: tercero,
    fk_bank_banco: Number(abono.id),
    fk_bank_puente: bancoPuente,
    cuenta_puente: compartida,
    cuenta_comision: comision,
    cuenta_retefuente: retefuente,
    cuenta_reteica: reteica,
    agrupar: 'dia',
  };
  const rp = php({ accion: 'red', cuerpo: red });
  const re = await erp(() =>
    tarjetas.guardarRed(actor, null, {
      nombre: red.nombre,
      idTercero: red.fk_soc,
      idBancoBanco: red.fk_bank_banco,
      idBancoPuente: red.fk_bank_puente,
      cuentaPuente: red.cuenta_puente,
      cuentaComision: red.cuenta_comision,
      cuentaRetefuente: red.cuenta_retefuente,
      cuentaReteica: red.cuenta_reteica,
      agrupar: 'dia',
    }),
  );
  igual('1 crear red: respuesta', rp.ok, re.ok);
  if (!rp.ok || !re.ok) throw new Error(`No se creó la red: ${JSON.stringify([rp, re])}`);
  const idRedPhp = Number((rp.r as { rowid: number }).rowid);
  const idRedErp = re.r.id;
  igual('1 crear red: fila', await redDb(dbPhp), await redDb(dbErpRoot));

  // 2. Leer
  const lp = php({
    accion: 'leer',
    post: { fk_red: idRedPhp },
    archivo: { ruta: rutaCsv, nombre: 'liquidacion diciembre.csv' },
  });
  const le = await erp(() => tarjetas.leerLiquidacion(actor, { idRed: idRedErp }, subido(rutaCsv)));
  const lpr = lp.r as {
    columnas: unknown;
    mapeo: Record<string, number>;
    fila_encabezado: number;
    muestra: unknown[];
  };
  if (!le.ok) throw new Error(`erp-node no leyó: ${le.error}`);
  igual('2 leer: columnas', lpr.columnas, le.r.columnas);
  igual('2 leer: fila de títulos', lpr.fila_encabezado, le.r.filaEncabezado);
  igual('2 leer: mapeo sugerido', lpr.mapeo, le.r.mapeo);
  igual('2 leer: muestra', lpr.muestra.length, le.r.muestra.length);
  const mapeo = JSON.stringify(le.r.mapeo);

  // 3. Revisar
  const vp = php({
    accion: 'revisar',
    post: { fk_red: idRedPhp, mapeo },
    archivo: { ruta: rutaCsv, nombre: 'liquidacion diciembre.csv' },
  });
  const ve = await erp(() => tarjetas.revisar(actor, { idRed: idRedErp, mapeo }, subido(rutaCsv)));
  if (!vp.ok || !ve.ok) throw new Error(`No se revisó: ${JSON.stringify([vp, ve])}`);
  type Rev = {
    filas: Array<Record<string, unknown>>;
    notas: Array<Record<string, unknown>>;
    totales: Record<string, unknown>;
    desde: string;
    hasta: string;
    ok: number;
    error: number;
    repetido: string;
  };
  const vpr = vp.r as Rev;
  const ver = ve.r as unknown as Rev;
  const fila = (f: Record<string, unknown>) => ({
    fila: f.fila,
    fecha: f.fecha,
    referencia: f.referencia,
    estado: f.estado,
    mensaje: f.mensaje,
    ...montos(f),
  });
  igual('3 revisar: filas', vpr.filas.map(fila), ver.filas.map(fila));
  const nota = (g: Record<string, unknown>) => ({
    fecha: g.fecha,
    filas: g.filas,
    bloqueado: g.bloqueado,
    ...montos(g),
  });
  igual('3 revisar: notas', vpr.notas.map(nota), ver.notas.map(nota));
  igual('3 revisar: totales', montos(vpr.totales), montos(ver.totales));
  igual(
    '3 revisar: resumen',
    [vpr.desde, vpr.hasta, vpr.ok, vpr.error, vpr.repetido],
    [ver.desde, ver.hasta, ver.ok, ver.error, ver.repetido],
  );

  // 4. Generar
  const gp = php({
    accion: 'revisar',
    post: { fk_red: idRedPhp, mapeo, confirmar: 1, nota: 'Comparador' },
    archivo: { ruta: rutaCsv, nombre: 'liquidacion diciembre.csv' },
  });
  const ge = await erp(() =>
    tarjetas.revisar(
      actor,
      { idRed: idRedErp, mapeo, confirmar: '1', nota: 'Comparador' },
      subido(rutaCsv),
    ),
  );
  igual(
    '4 generar: respuesta',
    [gp.ok, (gp.r as { notas?: string[] })?.notas],
    [ge.ok, ge.ok ? (ge.r as { notas: string[] }).notas : ge.error],
  );
  igual('4 generar: cargue', await carguesDb(dbPhp), await carguesDb(dbErpRoot));
  igual(
    '4 generar: notas, asientos y banco',
    await notasDb(dbPhp, await idsNotas(dbPhp)),
    await notasDb(dbErpRoot, await idsNotas(dbErpRoot)),
  );
  igual('4 generar: mapeo guardado', await redDb(dbPhp), await redDb(dbErpRoot));
  const archivoErp = readFileSync(
    join(
      DOCS_ERP,
      'integros/retenciones_tarjetas',
      String((ge.r as { id: number }).id),
      'liquidacion diciembre.csv',
    ),
  );
  igual('4 generar: archivo guardado', true, archivoErp.equals(readFileSync(rutaCsv)));

  // 5. Repetida
  const rp2 = php({
    accion: 'revisar',
    post: { fk_red: idRedPhp, mapeo },
    archivo: { ruta: rutaCsv, nombre: 'liquidacion diciembre.csv' },
  });
  const re2 = await erp(() => tarjetas.revisar(actor, { idRed: idRedErp, mapeo }, subido(rutaCsv)));
  igual(
    '5 repetida: aviso',
    (rp2.r as Rev).repetido !== '',
    re2.ok && (re2.r as unknown as Rev).repetido !== '',
  );
  const rp3 = php({
    accion: 'revisar',
    post: { fk_red: idRedPhp, mapeo, confirmar: 1 },
    archivo: { ruta: rutaCsv, nombre: 'liquidacion diciembre.csv' },
  });
  const re3 = await erp(() =>
    tarjetas.revisar(actor, { idRed: idRedErp, mapeo, confirmar: '1' }, subido(rutaCsv)),
  );
  igual('5 repetida: sin forzar 409', [rp3.ok, rp3.codigo], [re3.ok, re3.ok ? 0 : re3.codigo]);

  // 6. Pendiente e historial
  const pp = php({
    accion: 'pendiente',
    post: { fk_red: idRedPhp, fecha_desde: '2026-11-01', fecha_hasta: '2026-11-30', nota: 'PDF' },
    archivo: { ruta: rutaPdf, nombre: 'liquidacion noviembre.pdf' },
  });
  const pe = await erp(() =>
    tarjetas.pendiente(
      actor,
      { idRed: idRedErp, fechaDesde: '2026-11-01', fechaHasta: '2026-11-30', nota: 'PDF' },
      subido(rutaPdf),
    ),
  );
  igual('6 pendiente: respuesta', pp.ok, pe.ok);
  igual('6 pendiente: cargues', await carguesDb(dbPhp), await carguesDb(dbErpRoot));
  const hp = php({ accion: 'cargues', anio: 2026 });
  const he = await tarjetas.cargues(actor, 2026);
  const hist = (c: Record<string, unknown>) => ({
    red: c.red,
    desde: c.fecha_desde ?? c.fechaDesde,
    hasta: c.fecha_hasta ?? c.fechaHasta,
    estado: c.estado,
    archivo: c.archivo,
    filas: c.filas,
    notas: (c.notas as Array<{ ref: string }>).map((n) => n.ref),
    ...montos({ ...c, iva_ventas: 0 }),
  });
  igual(
    '6 historial del año',
    (hp.r as Array<Record<string, unknown>>).map(hist),
    (he as unknown as Array<Record<string, unknown>>).map(hist),
  );

  // 7. Anular
  const idCarguePhp = Number((gp.r as { rowid: number }).rowid);
  const idCargueErp = (ge.r as { id: number }).id;
  const ap = php({ accion: 'cargueAnular', post: { rowid: idCarguePhp } });
  const ae = await erp(() => tarjetas.anular(actor, idCargueErp));
  igual('7 anular: respuesta', ap.ok, ae.ok);
  igual('7 anular: cargues', await carguesDb(dbPhp), await carguesDb(dbErpRoot));
  igual(
    '7 anular: notas, asientos y banco',
    await notasDb(dbPhp, await idsNotas(dbPhp)),
    await notasDb(dbErpRoot, await idsNotas(dbErpRoot)),
  );

  // 8. Eliminar la red (con cargues: inactiva)
  const dp = php({ accion: 'redEliminar', post: { rowid: idRedPhp } });
  const de = await erp(() => tarjetas.eliminarRed(actor, idRedErp));
  igual(
    '8 eliminar: desactivada',
    (dp.r as { desactivada: number }).desactivada === 1,
    de.ok && de.r.desactivada,
  );
  igual('8 eliminar: fila', await redDb(dbPhp), await redDb(dbErpRoot));
} finally {
  await Promise.all([dbPhp.end(), dbErpRoot.end(), dbErpServicios.end()]);
}
console.log(fallas === 0 ? '\nComparador OK' : `\n${fallas} diferencia(s)`);
process.exit(fallas === 0 ? 0 : 1);
