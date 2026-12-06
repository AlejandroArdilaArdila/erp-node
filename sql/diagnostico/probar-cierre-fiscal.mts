/**
 * Sonda del Cierre fiscal sobre una COPIA de mercaboy con los permisos de producción de erp_node
 * más sql/2026-12-06_contabilidad-parametrizacion.sql: guarda las cuentas de resultado, vista
 * previa, genera el cierre de enero a noviembre de 2026 (nota validada, tipo cierre_fiscal, asiento
 * cuadrado que deja en cero las clases 4 a 7), rechaza un cierre cruzado y la fecha fuera del
 * periodo, la nota no se gestiona desde Notas, el periodo 13 cerrado impide anular y, reabierto,
 * anular borra el asiento. Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-cierre-fiscal.mts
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
const { CierreFiscalRepositorio } =
  await import('../../libs/domain/src/contabilidad/cierre-fiscal.repositorio.js');
const { CierreFiscalService } =
  await import('../../libs/domain/src/contabilidad/cierre-fiscal.service.js');
const { Reloj } = await import('../../libs/shared/src/index.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_cierre';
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
const volcado = join(tmpdir(), `cierre-${process.pid}.sql`);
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
try {
  const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
  const transacciones = new TransaccionesLegado(db, pool as never);
  const constantes = new ConstantesService(new ConstantesRepositorio(db), {
    dolibarrInstanceKey: '',
  } as never);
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
  const s = new CierreFiscalService(
    new CierreFiscalRepositorio(db),
    notasRepo,
    notas,
    bloqueos,
    periodos,
    constantes,
    transacciones,
    new Reloj(),
  );
  const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
  const filas = async <T,>(consulta: string, p: unknown[] = []) =>
    ((await pool.query(consulta, p)) as unknown as [T[]])[0];
  const contar = async (consulta: string, p: unknown[] = []) =>
    Number((await filas<{ n: number }>(consulta, p))[0]?.n);
  const falla = async (nombre: string, f: () => Promise<unknown>, patron?: RegExp) => {
    try {
      await f();
      ok(nombre, false, 'no falló');
    } catch (e) {
      const msg = String((e as { response?: { error?: string } }).response?.error ?? e);
      ok(nombre, !patron || patron.test(msg), msg);
    }
  };
  const auditoria = () =>
    contar(
      "SELECT COUNT(*) AS n FROM llx_integros_auditoria_cambios WHERE modulo = 'notas_contables'",
    );
  const a0 = await auditoria();
  const RANGO = { desde: '2026-01-01', hasta: '2026-11-30' };

  // Dos cuentas auxiliares activas de la clase 3 para utilidad y pérdida.
  const c3 = await filas<{ codigo: string }>(
    `SELECT cc.codigo FROM llx_cuentas_contables cc
      WHERE cc.estado = 1 AND cc.codigo LIKE '3%' AND LENGTH(cc.codigo) >= 6
        AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = cc.codigo)
      ORDER BY cc.codigo LIMIT 2`,
  );
  ok('hay cuentas auxiliares de la clase 3', c3.length === 2);
  const cuentas = await s.guardarCuentas(actor, {
    utilidad: c3[0]!.codigo,
    perdida: c3[1]!.codigo,
  });
  ok('guardar cuentas', cuentas.utilidad?.codigo === c3[0]!.codigo, JSON.stringify(cuentas));
  const inicio = await s.inicio(actor);
  ok('inicio', inicio.perdida?.codigo === c3[1]!.codigo, JSON.stringify(inicio.sugerido));

  const previa = await s.vistaPrevia(actor, RANGO);
  const cent = (v: string) => Math.round(Number(v) * 100);
  const todas = [...previa.lineas, ...(previa.resultado ? [previa.resultado] : [])];
  const dP = todas.reduce((a, l) => a + cent(l.debito), 0);
  const cP = todas.reduce((a, l) => a + cent(l.credito), 0);
  ok(
    'vista previa cuadrada',
    previa.lineas.length > 0 && dP === cP,
    `${previa.lineas.length} líneas, ${previa.resumen.tipo} ${previa.resumen.resultado}`,
  );
  ok(
    'empleados con tipo 3',
    previa.lineas.some((l) => l.tipoTercero === 3),
    `${previa.lineas.filter((l) => l.tipoTercero === 3).length} líneas de empleados`,
  );
  await falla(
    'fecha fuera del periodo',
    () => s.generar(actor, { ...RANGO, fecha: '2026-12-15' }),
    /dentro del periodo/,
  );

  const g = await s.generar(actor, { ...RANGO, fecha: '2026-11-30' });
  ok('generar', /^NC1126-\d{7}$/.test(g.ref), `${g.ref}, ${g.lineas} líneas`);
  const nota = (
    await filas<{ estado: number; tipo_nota: string; periodo_inicio: string; periodo_fin: string }>(
      'SELECT estado, tipo_nota, periodo_inicio, periodo_fin FROM llx_integros_notas_contables WHERE rowid = ?',
      [g.id],
    )
  )[0]!;
  ok(
    'nota de cierre',
    nota.estado === 10 &&
      nota.tipo_nota === 'cierre_fiscal' &&
      nota.periodo_inicio.startsWith('2026-01-01') &&
      nota.periodo_fin.startsWith('2026-11-30'),
    JSON.stringify(nota),
  );
  const asiento = await filas<{ d: string; c: string; n: number }>(
    "SELECT ROUND(SUM(debit), 2) AS d, ROUND(SUM(credit), 2) AS c, COUNT(*) AS n FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'nota_contable' AND piece_num = ?",
    [g.id],
  );
  ok(
    'asiento cuadrado',
    asiento[0]!.d === asiento[0]!.c && Number(asiento[0]!.n) === g.lineas,
    JSON.stringify(asiento[0]),
  );
  const sinCerrar = await contar(
    `SELECT COUNT(*) AS n FROM (SELECT numero_compte FROM llx_integros_accounting_bookkeeping
       WHERE entity = 1 AND doc_date BETWEEN '2026-01-01' AND '2026-11-30' AND LEFT(numero_compte, 1) IN ('4','5','6','7')
       GROUP BY numero_compte HAVING ABS(SUM(debit) - SUM(credit)) >= 0.005) t`,
  );
  ok('clases 4 a 7 en cero', sinCerrar === 0, `${sinCerrar} cuentas con saldo`);
  const otra = await s.vistaPrevia(actor, RANGO);
  ok('la vista previa no cuenta el propio cierre', otra.lineas.length === previa.lineas.length);
  await falla(
    'cierre cruzado',
    () => s.generar(actor, { desde: '2026-06-01', hasta: '2026-12-31', fecha: '2026-12-31' }),
    /cruza este periodo/,
  );
  await falla('no se anula desde Notas', () => notas.anular(actor, g.id), /cierre fiscal/);

  // Periodo 13 de 2026 cerrado en la copia (con su rango cierre_anual).
  comoRoot(`INSERT INTO llx_integros_periodo_bloqueo (entity, modo, fecha_desde, fecha_hasta, alcance, estado, motivo,
       fk_user_bloqueo, date_bloqueo)
     VALUES (1, 'periodo13', '2026-12-31', '2026-12-31', 'todo', 1, 'Sonda', 1, NOW());
     INSERT INTO llx_integros_periodo_bloqueo_rango (entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type)
     VALUES (1, LAST_INSERT_ID(), '2026-01-01', '2026-12-31', 'cierre_anual')`);
  await falla('periodo 13 impide anular', () => s.anular(actor, g.id), /periodo 13/);
  await falla(
    'periodo 13 impide generar',
    () => s.generar(actor, { desde: '2026-12-01', hasta: '2026-12-31', fecha: '2026-12-31' }),
    /periodo 13/,
  );
  comoRoot(
    "DELETE r, b FROM llx_integros_periodo_bloqueo b JOIN llx_integros_periodo_bloqueo_rango r ON r.fk_bloqueo = b.rowid WHERE b.motivo = 'Sonda'",
  );
  const hist = await s.anular(actor, g.id);
  const quedan = await contar(
    "SELECT COUNT(*) AS n FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'nota_contable' AND piece_num = ?",
    [g.id],
  );
  ok(
    'anular borra el asiento',
    quedan === 0 && hist.find((h) => h.id === g.id)?.estado === 20,
    `${quedan} filas`,
  );
  await falla('no anula dos veces', () => s.anular(actor, g.id), /ya está anulado/);
  const g2 = await s.generar(actor, { ...RANGO, fecha: '2026-11-30' });
  ok('anulado, se puede generar de nuevo', g2.id !== g.id, g2.ref);
  const a1 = await auditoria();
  ok('auditoría', a1 - a0 >= 3, `${a1 - a0} registros`);
} catch (e) {
  fallas++;
  console.error('✗ Error:', e);
} finally {
  await pool.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas === 0 ? 'Sonda OK' : `${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
