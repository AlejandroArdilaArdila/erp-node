/**
 * Sonda del Plan de cuentas sobre una COPIA de mercaboy con los permisos de producción de erp_node
 * más sql/2026-12-06_contabilidad-parametrizacion.sql: lista, crea, edita, inactiva y borra una
 * cuenta, comprueba los bloqueos (padre inexistente, código repetido, cuenta en uso) y que cada
 * cambio quede en la auditoría (módulo puc). Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-puc.mts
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
const { PucRepositorio } = await import('../../libs/domain/src/contabilidad/puc.repositorio.js');
const { PucService } = await import('../../libs/domain/src/contabilidad/puc.service.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_puc';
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
const volcado = join(tmpdir(), `puc-${process.pid}.sql`);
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
  const s = new PucService(new PucRepositorio(db), new TransaccionesLegado(db, pool as never), {
    ahora: () => new Date(),
  } as never);
  const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
  const auditoria = async () =>
    Number(
      (
        (await pool.query(
          "SELECT COUNT(*) AS n FROM llx_integros_auditoria_cambios WHERE modulo = 'puc'",
        )) as unknown as [Array<{ n: number }>]
      )[0][0]?.n,
    );
  const antes = await auditoria();
  const falla = async (nombre: string, f: () => Promise<unknown>) => {
    try {
      await f();
      ok(nombre, false);
    } catch {
      ok(nombre, true);
    }
  };

  const lista = await s.consultar({ desde: 0, cantidad: 5, orden: null, filtros: [] });
  ok('listado', lista.total > 0 && lista.filas.length > 0, `${lista.total} cuentas`);
  const cat = await s.catalogos();
  ok('catálogos', cat.tipos.length > 0 && cat.grupos.length > 0 && cat.clasificaciones.length > 0);
  const caja = (
    await s.consultar({
      desde: 0,
      cantidad: 1,
      orden: null,
      filtros: [{ campo: 'codigo', operador: 'igual', valores: ['110505'] }],
    })
  ).filas[0]!;
  const ficha = await s.ficha(caja.id);
  ok('ficha con usos', ficha.usos.length > 0, ficha.usos.map((u) => u.donde).join(', '));

  const datos = {
    codigo: '11050598',
    nombre: 'SONDA PUC',
    idTipo: ficha.idTipo,
    idGrupo: ficha.idGrupo,
    idClasificacion: ficha.idClasificacion,
    porcentaje: '2.5',
    manejaTercero: true,
  };
  const c = await s.crear(actor, datos);
  ok('crear', c.codigoPadre === '110505' && c.porcentaje === '2.5');
  await falla('código repetido', () => s.crear(actor, datos));
  await falla('padre inexistente', () => s.crear(actor, { ...datos, codigo: '99999999' }));
  const e = await s.editar(actor, c.id, { ...datos, nombre: 'SONDA PUC 2' });
  ok('editar', e.nombre === 'SONDA PUC 2');
  const i = await s.cambiarEstado(actor, c.id, false);
  ok('inactivar', !i.activa);
  await falla('no borra una cuenta en uso', () => s.eliminar(actor, caja.id));
  await falla('no cambia el código de una cuenta en uso', () =>
    s.editar(actor, caja.id, { ...datos, codigo: '110599', nombre: caja.nombre }),
  );
  await s.eliminar(actor, c.id);
  await falla('borrar', () => s.ficha(c.id));

  const despues = await auditoria();
  ok('auditoría', despues - antes === 4, `${despues - antes} registros`);
} catch (e) {
  fallas++;
  console.error('✗ Error:', e);
} finally {
  await pool.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas === 0 ? 'Sonda OK' : `${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
