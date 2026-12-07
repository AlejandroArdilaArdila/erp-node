/**
 * Sonda de la consolidación de retenciones que me practicaron (fase 2) sobre una COPIA de mercaboy
 * con los permisos de producción de erp_node más los scripts de contabilidad y de consolidación:
 * configuración, periodos, disponibles, consolidar (nota validada con asiento cuadrado, marcada como
 * consolidación), lo disponible baja, no se puede pasar de lo disponible, dos consolidaciones
 * simultáneas no usan el mismo saldo, historial, detalle y anular (libera lo usado).
 * Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-retenciones-consolidacion.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { NotasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/notas-contables.repositorio.js');
const { NotasContablesService } =
  await import('../../libs/domain/src/contabilidad/notas-contables.service.js');
const { NotasGeneradasService } =
  await import('../../libs/domain/src/contabilidad/notas-generadas.service.js');
const { PeriodosCerradosService } =
  await import('../../libs/domain/src/contabilidad/periodos-cerrados.service.js');
const { BloqueosPeriodosRepositorio } =
  await import('../../libs/domain/src/contabilidad/bloqueos-periodos.repositorio.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { RetencionesRecibidasRepositorio } =
  await import('../../libs/domain/src/contabilidad/retenciones-recibidas.repositorio.js');
const { RetencionesRecibidasService } =
  await import('../../libs/domain/src/contabilidad/retenciones-recibidas.service.js');
const { RetencionesConsolidacionRepositorio } =
  await import('../../libs/domain/src/contabilidad/retenciones-consolidacion.repositorio.js');
const { RetencionesConsolidacionService } =
  await import('../../libs/domain/src/contabilidad/retenciones-consolidacion.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { mkdtempSync, existsSync, readdirSync } = await import('node:fs');
const { Reloj } = await import('../../libs/shared/src/index.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_rcs';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
process.on('exit', () => {
  try {
    execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
      env: mysqlEnv,
    });
  } catch {
    console.error(`No se pudo borrar ${COPIA}: bórrela a mano.`);
  }
});
const volcado = join(tmpdir(), `rcs-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    '-e',
    `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  ],
  { env: mysqlEnv },
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], {
  env: mysqlEnv,
});
rmSync(volcado, { force: true });
const comoRoot = (consulta: string) =>
  execFileSync('mysql', [...mysqlArgs, COPIA, '-e', consulta], { env: mysqlEnv });

const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, [
  'sql/2026-12-06_contabilidad-parametrizacion.sql',
  'sql/2026-12-07_retenciones-consolidacion.sql',
]);
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: limitado.usuario,
  password: limitado.clave,
  database: COPIA,
  dateStrings: true,
  timezone: 'local',
  connectionLimit: 10,
});
let fallas = 0;
const ok = (nombre: string, cond: boolean, detalle = '') => {
  console.log(`${cond ? '✓' : '✗'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
  if (!cond) fallas++;
};
const docs = mkdtempSync(join(tmpdir(), 'rcs-docs-'));
process.on('exit', () => rmSync(docs, { recursive: true, force: true }));
try {
  const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
  const transacciones = new TransaccionesLegado(db, pool as never);
  const constantes = new ConstantesService(new ConstantesRepositorio(db), {
    dolibarrInstanceKey: '',
  } as never);
  const documentos = new DocumentosService(
    new DocumentosRepositorio(db),
    transacciones,
    constantes,
    { dolibarrDocumentsRoot: docs } as never,
    new Reloj(),
  );
  const bloqueos = new BloqueosPeriodosRepositorio(db);
  const periodos = new PeriodosCerradosService(bloqueos, constantes, transacciones);
  const notasRepo = new NotasContablesRepositorio(db);
  const notas = new NotasContablesService(
    notasRepo,
    periodos,
    constantes,
    transacciones,
    new Reloj(),
  );
  const retRepo = new RetencionesRecibidasRepositorio(db);
  const conciliacion = new RetencionesRecibidasService(
    retRepo,
    constantes,
    documentos,
    transacciones,
    new Reloj(),
  );
  const generadas = new NotasGeneradasService(notasRepo, notas, periodos, constantes, new Reloj());
  const s = new RetencionesConsolidacionService(
    new RetencionesConsolidacionRepositorio(db),
    retRepo,
    conciliacion,
    notasRepo,
    notas,
    generadas,
    constantes,
    transacciones,
    new Reloj(),
  );
  const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
  const filas = async <T,>(consulta: string, p: unknown[] = []) =>
    ((await pool.query(consulta, p)) as unknown as [T[]])[0];
  const falla = async (nombre: string, f: () => Promise<unknown>, patron?: RegExp) => {
    try {
      await f();
      ok(nombre, false, 'no falló');
    } catch (e) {
      const msg = String((e as { response?: { error?: string } }).response?.error ?? e);
      ok(nombre, !patron || patron.test(msg), msg);
    }
  };

  // ReteIVA de prueba a un cliente: bimestre 2 (57) y bimestre 4 (19) de 2026.
  const reteiva = (
    await filas<{ codigo: string }>(
      "SELECT codigo FROM llx_cuentas_contables WHERE fk_grupo_cuenta = 10 AND codigo LIKE '1%' AND estado = 1 ORDER BY codigo LIMIT 1",
    )
  )[0]!.codigo;
  const cliente = (
    await filas<{ id: number }>(
      "SELECT MIN(fk_tercero) AS id FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' AND tipo_tercero = 2 AND fk_tercero > 2",
    )
  )[0]!.id;
  for (const [f, v] of [
    ['2026-03-15', '57.00'],
    ['2026-07-02', '19.00'],
  ] as const) {
    comoRoot(`INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
        fk_docdet, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, numero_compte, label_compte,
        label_operation, base, debit, credit, sens, fk_user_author, date_creation, code_journal, journal_label)
      SELECT entity, piece_num, '${f}', doc_type, doc_ref, fk_doc, fk_docdet, 2, ${cliente}, thirdparty_code,
        subledger_account, '${reteiva}', 'Retención sonda', 'Sonda retención', 0, ${v}, 0, 'D', fk_user_author,
        NOW(), code_journal, journal_label
        FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' LIMIT 1`);
  }
  // Cuenta auxiliar activa de IVA por pagar y un tercero para la DIAN.
  const porPagar = (
    await filas<{ codigo: string }>(
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.codigo LIKE '2408%' AND c.estado = 1
          AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.codigo LIKE CONCAT(c.codigo, '_%'))
        ORDER BY c.codigo LIMIT 1`,
    )
  )[0]?.codigo;
  ok('hay cuenta auxiliar 2408', !!porPagar, porPagar ?? '');
  const dian = (await filas<{ id: number }>('SELECT MIN(rowid) AS id FROM llx_societe'))[0]!.id;

  await falla(
    'consolidar sin configuración',
    () =>
      s.consolidar(actor, {
        tipo: 'iva',
        periodo: '2026-B4',
        fecha: '2026-12-07',
        lineas: [],
      }),
    /Configure la cuenta/,
  );
  const cfg = await s.guardarConfig(actor, {
    sinCertificado: 'avisar',
    icaPeriodosSiguientes: 2,
    cuentas: { renta: '', iva: porPagar, ica: '' },
    terceros: { renta: 0, iva: dian, ica: 0 },
  });
  ok(
    'guardar configuración',
    cfg.cuentas.iva?.codigo === porPagar && cfg.terceros.iva?.id === dian,
  );
  await falla(
    'cuenta con subcuentas',
    () =>
      s.guardarConfig(actor, {
        sinCertificado: 'avisar',
        icaPeriodosSiguientes: 2,
        cuentas: { renta: '', iva: '24', ica: '' },
        terceros: { renta: 0, iva: dian, ica: 0 },
      }),
    /subcuentas|no existe/,
  );
  const per = await s.periodosDeclaracion({ tipo: 'iva', anio: '2026' });
  ok('periodos de IVA', per.length === 6 || per.length === 3, per.map((p) => p.clave).join(','));
  const B = per.length === 6 ? '2026-B4' : '2026-C2';

  const disp = async () =>
    (await s.disponibles(actor, { tipo: 'iva', periodo: B, idCiudad: '' })).filter(
      (d) => d.idTercero === cliente && d.cuenta === reteiva,
    );
  const d0 = await disp();
  ok(
    'disponibles del cliente',
    d0.length >= 1,
    d0.map((d) => `${d.periodoOrigen}:${d.disponible}:${d.ventana}`).join(' '),
  );
  const linea = (d: (typeof d0)[number], valor: string) => ({
    idTercero: d.idTercero,
    cuenta: d.cuenta,
    idCiudad: d.idCiudad,
    periodoOrigen: d.periodoOrigen,
    valor,
  });
  const a = d0.find((d) => d.disponible === '57.00' || d.registrado.endsWith('57.00')) ?? d0[0]!;
  const b = d0.find((d) => d !== a && d.seleccionable);
  const pedir = [linea(a, '50.00'), ...(b ? [linea(b, b.disponible)] : [])];
  const base = { tipo: 'iva', periodo: B, fecha: '2026-12-07', numeroDeclaracion: 'SONDA-1' };
  await falla(
    'avisos sin confirmar',
    () => s.consolidar(actor, { ...base, lineas: pedir }),
    /avisos/,
  );
  const r = await s.consolidar(actor, { ...base, lineas: pedir, confirmarAvisos: true });
  const esperado = (5000 + (b ? Math.round(Number(b.disponible) * 100) : 0)) / 100;
  ok('consolidar', Number(r.total) === esperado, JSON.stringify(r));
  const [nota] = await filas<{ estado: number; tipo_nota: string; ref: string; rowid: number }>(
    `SELECT n.rowid, n.estado, n.tipo_nota, n.ref FROM llx_integros_notas_contables n
       JOIN llx_integros_ret_consolidacion c ON c.fk_nota_contable = n.rowid WHERE c.rowid = ?`,
    [r.id],
  );
  ok(
    'nota validada y marcada',
    nota?.estado === 10 && nota.tipo_nota === 'consolidacion_retenciones' && nota.ref === r.refNota,
    JSON.stringify(nota),
  );
  const [as] = await filas<{ d: string; c: string; n: number }>(
    `SELECT ROUND(SUM(debit), 2) AS d, ROUND(SUM(credit), 2) AS c, COUNT(*) AS n FROM llx_integros_accounting_bookkeeping
      WHERE doc_type = 'nota_contable' AND fk_doc = ?`,
    [nota?.rowid],
  );
  ok(
    'asiento cuadrado',
    Number(as?.d) === esperado && Number(as?.c) === esperado,
    JSON.stringify(as),
  );

  const d1 = await disp();
  const a1 = d1.find((d) => d.clave === a.clave);
  ok(
    'lo disponible baja',
    a1?.disponible === (Math.round(Number(a.disponible) * 100 - 5000) / 100).toFixed(2),
    a1?.disponible ?? 'sin fila',
  );
  ok('lo usado completo desaparece', !b || !d1.some((d) => d.clave === b.clave));
  const conc = await conciliacion.conciliacion(actor, {
    anio: '2026',
    agrupar: 'periodo',
    tipo: 'iva',
  });
  const fa = conc.find((f) => f.idTercero === cliente && f.periodo === a.periodoOrigen);
  ok(
    'la nota no cuenta como registrado',
    fa?.registrado === a.registrado,
    `${fa?.registrado} / ${a.registrado} consolidado ${fa?.consolidado}`,
  );

  await falla(
    'pasar de lo disponible',
    () => s.consolidar(actor, { ...base, lineas: [linea(a, '99.00')], confirmarAvisos: true }),
    /supera/,
  );

  // Dos consolidaciones a la vez del mismo saldo: solo una pasa.
  const resto = a1!.disponible;
  const intentos = await Promise.allSettled([
    s.consolidar(actor, { ...base, lineas: [linea(a, resto)], confirmarAvisos: true }),
    s.consolidar(actor, { ...base, lineas: [linea(a, resto)], confirmarAvisos: true }),
  ]);
  const bien = intentos.filter((x) => x.status === 'fulfilled').length;
  const motivo = intentos
    .filter((x): x is PromiseRejectedResult => x.status === 'rejected')
    .map((x) =>
      String((x.reason as { response?: { error?: string } }).response?.error ?? x.reason),
    );
  ok('simultáneas: solo una usa el saldo', bien === 1, motivo.join(' | '));

  const hist = await s.consolidaciones(actor, { anio: '2026', tipo: 'iva' });
  ok(
    'historial',
    hist.filter((h) => h.estado === 'activa').length === 2,
    `${hist.length} consolidaciones`,
  );
  const det = await s.detalle(actor, r.id);
  ok('detalle', det.length === pedir.length && det[0]?.soporteTexto !== '', JSON.stringify(det[0]));

  await s.anular(actor, r.id);
  const [n2] = await filas<{ estado: number }>(
    'SELECT estado FROM llx_integros_notas_contables WHERE rowid = ?',
    [nota?.rowid],
  );
  const [as2] = await filas<{ s: string }>(
    `SELECT ROUND(SUM(debit - credit), 2) AS s FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'nota_contable' AND fk_doc = ?`,
    [nota?.rowid],
  );
  ok(
    'anular: nota anulada y asiento sin efecto',
    n2?.estado === 20 && Number(as2?.s ?? 0) === 0,
    JSON.stringify({ n2, as2 }),
  );
  const d2 = await disp();
  ok(
    'anular libera lo usado',
    d2.find((d) => d.clave === a.clave)?.disponible === '50.00',
    d2.find((d) => d.clave === a.clave)?.disponible ?? 'sin fila',
  );
  ok('anular libera la segunda retención', !b || d2.some((d) => d.clave === b.clave));
  await falla('anular de nuevo', () => s.anular(actor, r.id), /ya está anulada/);
} catch (e) {
  fallas++;
  console.error('✗ Error:', e);
} finally {
  await pool.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas === 0 ? 'Sonda OK' : `${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
