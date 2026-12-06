/**
 * Sonda de Retenciones que me practicaron sobre una COPIA de mercaboy con los permisos de producción
 * de erp_node más sql/2026-12-06_contabilidad-parametrizacion.sql y una carpeta de documentos
 * temporal: conciliación por periodo y por año (lo registrado cuadra con el libro), detalle,
 * certificado con soporte (crear, reemplazar el soporte, eliminar), estado manual y su validación.
 * Borra la copia y la carpeta al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-retenciones.mts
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
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { mkdtempSync, existsSync, readdirSync } = await import('node:fs');
const { Reloj } = await import('../../libs/shared/src/index.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_ret';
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
const volcado = join(tmpdir(), `ret-${process.pid}.sql`);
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
]);
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: limitado.usuario,
  password: limitado.clave,
  database: COPIA,
  dateStrings: true,
  timezone: 'local',
});
let fallas = 0;
const ok = (nombre: string, cond: boolean, detalle = '') => {
  console.log(`${cond ? '✓' : '✗'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
  if (!cond) fallas++;
};
const docs = mkdtempSync(join(tmpdir(), 'ret-docs-'));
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
  const s = new RetencionesRecibidasService(
    new RetencionesRecibidasRepositorio(db),
    constantes,
    documentos,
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
  const cent = (v: string | number) => Math.round(Number(v) * 100);

  // Retenciones de prueba en la copia: renta, ReteIVA y ReteICA a un cliente (copia de un movimiento real).
  const cuenta = async (grupo: number) =>
    (
      await filas<{ codigo: string }>(
        "SELECT codigo FROM llx_cuentas_contables WHERE fk_grupo_cuenta = ? AND codigo LIKE '1%' AND estado = 1 ORDER BY codigo LIMIT 1",
        [grupo],
      )
    )[0]?.codigo;
  const cliente = (
    await filas<{ id: number }>(
      "SELECT MIN(fk_tercero) AS id FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' AND tipo_tercero = 2 AND fk_tercero > 2",
    )
  )[0]!.id;
  const movs: Array<[number, string, string]> = [
    [11, '2026-03-15', '25.50'],
    [11, '2026-09-20', '14.50'],
    [10, '2026-03-15', '57.00'],
    [10, '2026-07-02', '19.00'],
    [9, '2026-05-10', '8.30'],
  ];
  for (const [grupo, f, v] of movs) {
    const c = await cuenta(grupo);
    if (!c) continue;
    comoRoot(`INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
        fk_docdet, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, numero_compte, label_compte,
        label_operation, base, debit, credit, sens, fk_user_author, date_creation, code_journal, journal_label)
      SELECT entity, piece_num, '${f}', doc_type, doc_ref, fk_doc, fk_docdet, 2, ${cliente}, thirdparty_code,
        subledger_account, '${c}', 'Retención sonda', 'Sonda retención', 0, ${v}, 0, 'D', fk_user_author,
        NOW(), code_journal, journal_label
        FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' LIMIT 1`);
  }

  const inicio = await s.inicio(actor);
  ok('inicio', inicio.anios.includes(2026), JSON.stringify(inicio));
  const conc = await s.conciliacion(actor, { anio: '2026', agrupar: 'periodo' });
  const directo = (
    await filas<{ v: string }>(
      `SELECT ROUND(SUM(b.debit - b.credit), 2) AS v FROM llx_integros_accounting_bookkeeping b
         JOIN llx_cuentas_contables cc ON CONVERT(cc.codigo USING utf8mb4) COLLATE utf8mb4_general_ci = CONVERT(b.numero_compte USING utf8mb4) COLLATE utf8mb4_general_ci
        WHERE b.entity = 1 AND YEAR(b.doc_date) = 2026 AND b.numero_compte LIKE '1%' AND cc.fk_grupo_cuenta IN (11,10,7,8,9)`,
    )
  )[0]!.v;
  const suma = conc.reduce((a, f) => a + cent(f.registrado), 0);
  ok('conciliación por periodo', conc.length > 0, `${conc.length} filas`);
  ok('registrado = libro', suma === cent(directo ?? 0), `${suma / 100} / ${directo}`);
  const anual = await s.conciliacion(actor, { anio: '2026', agrupar: 'anio' });
  ok(
    'por año suma lo mismo',
    anual.reduce((a, f) => a + cent(f.registrado), 0) === suma,
    `${anual.length} filas`,
  );
  await falla('consulta inválida', () => s.conciliacion(actor, { anio: 'x' }));

  const f = conc.find((x) => x.idTercero > 0 && x.tipo !== 'ica') ?? conc[0]!;
  const det = await s.detalle(actor, {
    anio: '2026',
    idTercero: String(f.idTercero),
    tipo: f.tipo,
    idCiudad: String(f.idCiudad),
    periodo: f.periodo,
  });
  ok(
    'detalle suma la fila',
    det.movimientos.reduce((a, m) => a + cent(m.valor), 0) === cent(f.registrado),
    `${det.movimientos.length} movimientos, ${f.registrado}`,
  );

  // Certificado por lo registrado en el periodo de la fila.
  const hasta = det.movimientos.at(-1)!.fecha;
  const entrada = {
    idTercero: String(f.idTercero),
    tipo: f.tipo,
    idCiudad: '',
    fechaDesde: `${hasta.slice(0, 7)}-01`,
    fechaHasta: hasta,
    base: '0',
    valor: f.registrado,
    numero: 'SONDA-1',
    fechaExpedicion: '',
    fechaRecibido: '2026-12-01',
    nota: 'Sonda',
  };
  const pdf = (n: string) => ({ originalname: n, buffer: Buffer.from('%PDF-1.4 sonda'), size: 14 });
  const c = await s.guardarCertificado(actor, null, entrada, pdf('primero.pdf'));
  ok(
    'crear certificado con soporte',
    c.archivo === 'primero.pdf' && c.valor === f.registrado,
    JSON.stringify(c),
  );
  const carpeta = join(docs, 'integros/retenciones_certificados', String(c.id));
  ok(
    'soporte en documents/integros/retenciones_certificados',
    existsSync(join(carpeta, 'primero.pdf')),
  );
  const despues = await s.conciliacion(actor, { anio: '2026', agrupar: 'periodo' });
  ok('la fila queda conciliada', despues.find((x) => x.clave === f.clave)?.estado === 'conciliada');
  const c2 = await s.guardarCertificado(
    actor,
    c.id,
    { ...entrada, numero: 'SONDA-2' },
    pdf('segundo.pdf'),
  );
  ok(
    'reemplazar soporte',
    c2.archivo === 'segundo.pdf' &&
      readdirSync(carpeta).join() === 'segundo.pdf' &&
      c2.numero === 'SONDA-2',
    readdirSync(carpeta).join(),
  );
  const soporte = await s.abrirSoporte(actor, c.id);
  soporte.flujo.destroy();
  ok('abrir soporte', soporte.nombre === 'segundo.pdf');
  const lista = await s.certificados(actor, { anio: '2026' });
  ok(
    'listado de certificados',
    lista.some((x) => x.id === c.id),
  );
  await falla(
    'soporte que no es PDF',
    () =>
      s.guardarCertificado(actor, c.id, entrada, {
        originalname: 'x.pdf',
        buffer: Buffer.from('hola'),
        size: 4,
      }),
    /PDF o imagen/,
  );
  await s.eliminarCertificado(actor, c.id);
  ok('eliminar certificado y carpeta', !existsSync(carpeta));
  await falla('eliminar de nuevo', () => s.eliminarCertificado(actor, c.id), /no existe/);

  // Estado manual en una fila sin certificado.
  const sin = despues.find((x) => x.estado === 'sin_certificado' && x.marcable);
  if (sin) {
    const fila = {
      idTercero: sin.idTercero,
      tipo: sin.tipo,
      idCiudad: sin.idCiudad,
      periodo: sin.periodo,
      agrupar: 'periodo',
    };
    await s.marcarEstado(actor, { ...fila, estado: 'reclamada', nota: 'Sonda' });
    const r = await s.conciliacion(actor, { anio: '2026', agrupar: 'periodo' });
    ok('estado manual', r.find((x) => x.clave === sin.clave)?.estado === 'reclamada');
    await s.marcarEstado(actor, { ...fila, estado: '' });
    const r2 = await s.conciliacion(actor, { anio: '2026', agrupar: 'periodo' });
    ok('quitar estado', r2.find((x) => x.clave === sin.clave)?.estado === 'sin_certificado');
  } else {
    ok('hay fila sin certificado para marcar', false);
  }
  await falla(
    'periodo inválido',
    () =>
      s.marcarEstado(actor, {
        idTercero: f.idTercero,
        tipo: 'iva',
        idCiudad: 0,
        periodo: '2026-B9',
        estado: 'reclamada',
      }),
    /Periodo/,
  );
} catch (e) {
  fallas++;
  console.error('✗ Error:', e);
} finally {
  await pool.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas === 0 ? 'Sonda OK' : `${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
