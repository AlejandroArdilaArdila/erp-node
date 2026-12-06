/**
 * Sonda de Notas contables sobre una COPIA de mercaboy con los permisos de producción de erp_node
 * más sql/2026-12-06_contabilidad-parametrizacion.sql: crea y edita un borrador, lo valida
 * (consecutivo y asiento cuadrado), lo modifica y revalida conservando la referencia, clona,
 * cierra octubre en la copia y comprueba que modificar se rechaza y que anular deja el asiento
 * contrario con fecha de hoy; revisa la auditoría global. Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-notas.mts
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
const { Reloj } = await import('../../libs/shared/src/index.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_notas';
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
const volcado = join(tmpdir(), `notas-${process.pid}.sql`);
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
  const s = new NotasContablesService(
    new NotasContablesRepositorio(db),
    new PeriodosCerradosService(new BloqueosPeriodosRepositorio(db), constantes, transacciones),
    constantes,
    transacciones,
    new Reloj(),
  );
  const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
  const filas = async <T,>(consulta: string, p: unknown[] = []) =>
    ((await pool.query(consulta, p)) as unknown as [T[]])[0];
  const contar = async (consulta: string, p: unknown[] = []) =>
    Number((await filas<{ n: number }>(consulta, p))[0]?.n);
  const auditoria = () =>
    contar(
      "SELECT COUNT(*) AS n FROM llx_integros_auditoria_cambios WHERE modulo = 'notas_contables'",
    );
  const libro = (id: number) =>
    filas<{ debit: string; credit: string; doc_date: string }>(
      "SELECT debit, credit, doc_date FROM llx_integros_accounting_bookkeeping WHERE doc_type = 'nota_contable' AND fk_doc = ?",
      [id],
    );
  const suma = (f: Array<{ debit: string; credit: string }>) =>
    f.reduce((a, x) => [a[0]! + Number(x.debit), a[1]! + Number(x.credit)], [0, 0]);
  const falla = async (nombre: string, f: () => Promise<unknown>, patron?: RegExp) => {
    try {
      await f();
      ok(nombre, false, 'no falló');
    } catch (e) {
      const msg = String((e as { response?: { error?: string } }).response?.error ?? e);
      ok(nombre, !patron || patron.test(msg), msg);
    }
  };
  const a0 = await auditoria();

  // Dos cuentas auxiliares activas que no son de bancos, y un tercero.
  const cuentas = await filas<{ codigo: string }>(
    `SELECT cc.codigo FROM llx_cuentas_contables cc
      WHERE cc.estado = 1 AND LENGTH(cc.codigo) >= 6
        AND NOT EXISTS (SELECT 1 FROM llx_cuentas_contables h WHERE h.fk_cuenta_padre = cc.codigo)
        AND cc.codigo NOT IN (SELECT account_number FROM llx_bank_account WHERE account_number IS NOT NULL)
      ORDER BY cc.codigo LIMIT 2`,
  );
  const [c1, c2] = [cuentas[0]!.codigo, cuentas[1]!.codigo];
  const tercero = (
    await filas<{ rowid: number }>('SELECT MIN(rowid) AS rowid FROM llx_societe')
  )[0]!.rowid;
  const banco = (
    await filas<{ a: string }>(
      "SELECT account_number AS a FROM llx_bank_account WHERE clos = 0 AND account_number <> '' LIMIT 1",
    )
  )[0]?.a;
  const linea = (cuenta: string, debito: string, credito: string, tipoTercero = 2) => ({
    cuenta,
    tipoTercero,
    idTercero: tipoTercero === 2 ? tercero : 0,
    idCentroCostos: null,
    base: '0',
    detalle: 'Sonda',
    descripcion: 'Sonda nota',
    debito,
    credito,
  });

  const cat = await s.catalogos();
  ok('catálogos', cat.empresa !== '');
  const b = await s.guardar(actor, null, {
    fecha: '2026-10-15',
    observacion: 'Sonda',
    lineas: [linea(c1, '100.5', '0'), linea(c2, '0', '100.5', 0)],
  });
  ok('crear borrador', b.estado === 0 && /^\(PROV\d+\)$/.test(b.ref), b.ref);
  await falla(
    'débito y crédito a la vez',
    () => s.guardar(actor, b.id, { fecha: '2026-10-15', lineas: [linea(c1, '1', '1')] }),
    /solo uno/,
  );
  if (banco) {
    await falla(
      'cuenta de banco',
      () => s.guardar(actor, b.id, { fecha: '2026-10-15', lineas: [linea(banco, '1', '0')] }),
      /banc/,
    );
  }
  const e = await s.guardar(actor, b.id, {
    fecha: '2026-10-15',
    observacion: 'Sonda editada',
    lineas: [linea(c1, '100.5', '0'), linea(c2, '0', '90', 0)],
  });
  ok('editar borrador', e.totales.diferencia === '10.50', e.totales.diferencia);
  await falla('no valida descuadrada', () => s.validarNota(actor, b.id), /no cuadra/);
  await s.guardar(actor, b.id, {
    fecha: '2026-10-15',
    observacion: 'Sonda editada',
    lineas: [linea(c1, '100.5', '0'), linea(c2, '0', '100.5', 0)],
  });
  const v = await s.validarNota(actor, b.id);
  ok('validar con consecutivo', v.estado === 10 && /^NC1026-\d{7}$/.test(v.ref), v.ref);
  const [d, c] = suma(await libro(b.id));
  ok('asiento cuadrado', d === 100.5 && c === 100.5, `${d} / ${c}`);
  await falla('no se guarda validada', () =>
    s.guardar(actor, b.id, { fecha: '2026-10-15', lineas: [linea(c1, '1', '0')] }),
  );
  const m = await s.modificar(actor, b.id);
  ok('modificar a borrador', m.estado === 0 && (await libro(b.id)).length === 0);
  const v2 = await s.validarNota(actor, b.id);
  ok('revalidar conserva la referencia', v2.ref === v.ref, v2.ref);

  const clon = await s.clonar(actor, b.id);
  ok('clonar', clon.estado === 0 && clon.lineas.length === 2 && clon.id !== b.id);
  const lista = await s.consultar({ desde: 0, cantidad: 10, orden: null, filtros: [] });
  ok('listado', lista.total >= 2, `${lista.total} notas`);

  // Octubre cerrado en la copia.
  comoRoot(`INSERT INTO llx_integros_periodo_bloqueo (entity, modo, fecha_desde, fecha_hasta, alcance, estado, motivo,
       fk_user_bloqueo, date_bloqueo)
     VALUES (1, 'mes', '2026-10-01', '2026-10-31', 'todo', 1, 'Sonda', 1, NOW());
     INSERT INTO llx_integros_periodo_bloqueo_rango (entity, fk_bloqueo, fecha_desde, fecha_hasta, doc_type)
     VALUES (1, LAST_INSERT_ID(), '2026-10-01', '2026-10-31', NULL)`);
  await falla('no modifica en mes cerrado', () => s.modificar(actor, b.id), /periodo cerrado/);
  await falla(
    'no guarda borrador en mes cerrado',
    () =>
      s.guardar(actor, clon.id, {
        fecha: '2026-10-15',
        lineas: [linea(c1, '1', '0'), linea(c2, '0', '1', 0)],
      }),
    /cerrad/i,
  );
  const an = await s.anular(actor, b.id);
  const asientos = await libro(b.id);
  const [d2, c2b] = suma(asientos);
  const hoy = new Date().toLocaleDateString('sv');
  ok(
    'anular con asiento contrario',
    an.estado === 20 &&
      asientos.length === 4 &&
      d2 === c2b &&
      asientos.filter((x) => x.doc_date.startsWith(hoy)).length === 2,
    `${asientos.length} líneas, ${d2} / ${c2b}`,
  );
  await falla('no anula dos veces', () => s.anular(actor, b.id), /ya está anulado/);
  await falla('no valida anulada', () => s.validarNota(actor, b.id));
  const borrador = await s.anular(actor, clon.id);
  ok('anular borrador', borrador.estado === 20);

  const a1 = await auditoria();
  ok('auditoría', a1 - a0 >= 8, `${a1 - a0} registros`);
} catch (e) {
  fallas++;
  console.error('✗ Error:', e);
} finally {
  await pool.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas === 0 ? 'Sonda OK' : `${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
