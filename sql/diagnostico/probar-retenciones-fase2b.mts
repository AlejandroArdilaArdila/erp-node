/**
 * Sonda de retenciones que me practicaron, fase 2b, sobre una COPIA de mercaboy con los permisos de
 * producción de erp_node más los scripts de contabilidad, consolidación y solicitudes: ajuste de la
 * diferencia de una fila (nota validada, asiento cuadrado, lo registrado cambia), cargue de
 * certificados desde CSV (vista previa, guardar, repetidos) y solicitud por correo (el envío es de
 * mentira; queda el registro y la conciliación lo muestra). Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-retenciones-fase2b.mts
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
const { RetencionesAjusteService } =
  await import('../../libs/domain/src/contabilidad/retenciones-ajuste.service.js');
const { RetencionesCargueService } =
  await import('../../libs/domain/src/contabilidad/retenciones-cargue.service.js');
const { RetencionesSolicitudesService } =
  await import('../../libs/domain/src/contabilidad/retenciones-solicitudes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { mkdtempSync } = await import('node:fs');
const { Reloj } = await import('../../libs/shared/src/index.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_rfb';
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
const volcado = join(tmpdir(), `rfb-${process.pid}.sql`);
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
  'sql/2026-12-07_retenciones-solicitudes.sql',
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
const docs = mkdtempSync(join(tmpdir(), 'rfb-docs-'));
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
  const ajuste = new RetencionesAjusteService(
    retRepo,
    conciliacion,
    notasRepo,
    notas,
    generadas,
    periodos,
    transacciones,
  );
  const cargue = new RetencionesCargueService(retRepo, transacciones, new Reloj());
  const enviados: Array<{ to: string; subject: string }> = [];
  const correo = {
    remitente: async () => 'sonda@empresa.co',
    enviar: async (m: { to: string; subject: string }) => {
      enviados.push(m);
    },
  };
  const solicitudes = new RetencionesSolicitudesService(
    retRepo,
    conciliacion,
    constantes,
    correo as never,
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

  // ReteIVA de prueba a un cliente: 57,00 en el bimestre 2 de 2026 (marzo).
  const reteiva = (
    await filas<{ codigo: string }>(
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.fk_grupo_cuenta = 10 AND c.codigo LIKE '1%' AND c.estado = 1
          AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.codigo LIKE CONCAT(c.codigo, '_%'))
        ORDER BY c.codigo LIMIT 1`,
    )
  )[0]!.codigo;
  const cliente = (
    await filas<{ id: number }>(
      "SELECT MIN(fk_tercero) AS id FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' AND tipo_tercero = 2 AND fk_tercero > 2",
    )
  )[0]!.id;
  comoRoot(`INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
      fk_docdet, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, numero_compte, label_compte,
      label_operation, base, debit, credit, sens, fk_user_author, date_creation, code_journal, journal_label)
    SELECT entity, piece_num, '2026-03-15', doc_type, doc_ref, fk_doc, fk_docdet, 2, ${cliente}, thirdparty_code,
      subledger_account, '${reteiva}', 'Retención sonda', 'Sonda retención', 0, 57, 0, 'D', fk_user_author,
      NOW(), code_journal, journal_label
      FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' LIMIT 1`);
  comoRoot(
    `UPDATE llx_societe SET siren = '900777555', email = 'agente@sonda.co' WHERE rowid = ${cliente}`,
  );
  const per = (await conciliacion.periodicidad()).iva === 'cuatrimestral' ? '2026-C1' : '2026-B2';
  const fila = async () =>
    (
      await conciliacion.conciliacion(actor, { anio: '2026', agrupar: 'periodo', tipo: 'iva' })
    ).find((f) => f.idTercero === cliente && f.periodo === per);
  const f0 = await fila();
  ok('fila de la conciliación', f0?.registrado === '57.00', JSON.stringify(f0?.registrado));

  // Ajuste: baja 7,00 contra una cuenta auxiliar de ingresos.
  const cuentas = await ajuste.cuentasRetencion({ tipo: 'iva' });
  ok(
    'cuentas de retención',
    cuentas.some((c) => c.codigo === reteiva),
    `${cuentas.length} cuentas`,
  );
  const contra = (
    await filas<{ codigo: string }>(
      `SELECT c.codigo FROM llx_cuentas_contables c WHERE c.codigo LIKE '42%' AND c.estado = 1
          AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.codigo LIKE CONCAT(c.codigo, '_%'))
          AND c.codigo NOT IN (SELECT account_number FROM llx_bank_account WHERE account_number IS NOT NULL)
        ORDER BY c.codigo LIMIT 1`,
    )
  )[0]!.codigo;
  const base = {
    idTercero: cliente,
    tipo: 'iva',
    idCiudad: 0,
    periodo: per,
    cuenta: reteiva,
    contrapartida: contra,
    fecha: '2026-03-31',
    valor: '-7',
  };
  await falla(
    'ajuste fuera del periodo',
    () => ajuste.ajustar(actor, { ...base, fecha: '2026-05-02' }),
    /dentro del periodo/,
  );
  await falla('ajuste en cero', () => ajuste.ajustar(actor, { ...base, valor: '0' }), /cero/);
  const aj = await ajuste.ajustar(actor, base);
  ok('ajustar', /^.+$/.test(aj.refNota) && aj.valor === '-7.00', JSON.stringify(aj));
  const [nota] = await filas<{ estado: number; tipo_nota: string; ref: string }>(
    'SELECT estado, tipo_nota, ref FROM llx_integros_notas_contables WHERE rowid = ?',
    [aj.idNota],
  );
  ok(
    'nota de ajuste validada y marcada',
    nota?.estado === 10 && nota.tipo_nota === 'ajuste_retenciones' && nota.ref === aj.refNota,
    JSON.stringify(nota),
  );
  const [as] = await filas<{ d: string; c: string; n: number }>(
    `SELECT ROUND(SUM(debit), 2) AS d, ROUND(SUM(credit), 2) AS c, COUNT(*) AS n FROM llx_integros_accounting_bookkeeping
      WHERE doc_type = 'nota_contable' AND fk_doc = ?`,
    [aj.idNota],
  );
  ok(
    'asiento del ajuste cuadrado',
    Number(as?.d) === 7 && Number(as?.c) === 7 && Number(as?.n) === 2,
    JSON.stringify(as),
  );
  const f1 = await fila();
  ok(
    'el ajuste baja lo registrado de la fila',
    f1?.registrado === '50.00',
    f1?.registrado ?? 'sin fila',
  );

  // Cargue de certificados desde CSV: vista previa, guardar y repetidos.
  const csv = [
    'NIT;Tipo;Desde;Hasta;Base;Valor retenido;Número del certificado',
    `900.777.555-1;ReteIVA;2026-03-01;2026-04-30;380.000;50;SONDA-1`,
    `123;IVA;2026-03-01;2026-04-30;;10;`,
  ].join('\n');
  const archivo = { originalname: 'sonda.csv', buffer: Buffer.from(csv, 'utf8'), size: csv.length };
  const vp = await cargue.cargar(actor, archivo, false);
  ok(
    'vista previa del cargue',
    vp.ok === 1 && vp.error === 1 && vp.guardados === 0,
    JSON.stringify(vp.filas.map((f) => f.estado)),
  );
  const g = await cargue.cargar(actor, archivo, true);
  ok('guardar el cargue', g.guardados === 1, JSON.stringify({ ok: g.ok, guardados: g.guardados }));
  const [cert] = await filas<{ origen: string; valor: string; base: string }>(
    "SELECT origen, valor, base FROM llx_integros_ret_certificado WHERE numero = 'SONDA-1'",
  );
  ok(
    'certificado guardado desde Excel',
    cert?.origen === 'excel' && Number(cert.valor) === 50,
    JSON.stringify(cert),
  );
  const otra = await cargue.cargar(actor, archivo, true);
  ok('el mismo archivo otra vez queda repetido', otra.guardados === 0 && otra.duplicado === 1);
  const f2 = await fila();
  ok(
    'la fila queda conciliada',
    f2?.estadoAuto === 'conciliada',
    `${f2?.registrado} / ${f2?.certificado}`,
  );
  ok('plantilla', cargue.plantilla().length > 1000);

  // Solicitud por correo (el envío es de mentira): vista previa, enviar y registro.
  comoRoot(`INSERT INTO llx_integros_accounting_bookkeeping (entity, piece_num, doc_date, doc_type, doc_ref, fk_doc,
      fk_docdet, tipo_tercero, fk_tercero, thirdparty_code, subledger_account, numero_compte, label_compte,
      label_operation, base, debit, credit, sens, fk_user_author, date_creation, code_journal, journal_label)
    SELECT entity, piece_num, '2026-07-15', doc_type, doc_ref, fk_doc, fk_docdet, 2, ${cliente}, thirdparty_code,
      subledger_account, '${reteiva}', 'Retención sonda', 'Sonda retención', 0, 19, 0, 'D', fk_user_author,
      NOW(), code_journal, journal_label
      FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'customer_invoice' LIMIT 1`);
  const sinCert = (
    await conciliacion.conciliacion(actor, { anio: '2026', agrupar: 'periodo', tipo: 'iva' })
  ).find((f) => f.idTercero === cliente && f.estadoAuto === 'sin_certificado');
  ok('fila sin certificado', !!sinCert, sinCert?.clave ?? '');
  const pedido = { anio: 2026, agrupar: 'periodo', claves: [sinCert!.clave] };
  const prev = await solicitudes.vistaPrevia(actor, pedido);
  ok(
    'vista previa de la solicitud',
    prev.agentes.length === 1 && prev.agentes[0]?.email === 'agente@sonda.co',
    JSON.stringify(prev.agentes[0]),
  );
  const env = await solicitudes.enviar(actor, pedido);
  ok(
    'enviar la solicitud',
    env.enviados === 1 && enviados.length === 1 && enviados[0]?.to === 'agente@sonda.co',
    JSON.stringify(env),
  );
  const hist = await solicitudes.historial(actor, { anio: '2026' });
  ok(
    'historial de solicitudes',
    hist.length === 1 && hist[0]?.estado === 'enviado' && hist[0].filas === 1,
    JSON.stringify(hist[0]),
  );
  const f3 = (
    await conciliacion.conciliacion(actor, { anio: '2026', agrupar: 'periodo', tipo: 'iva' })
  ).find((f) => f.clave === sinCert!.clave);
  ok(
    'la conciliación muestra el certificado pedido',
    (f3?.solicitado ?? '') !== '',
    f3?.solicitado ?? '',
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
