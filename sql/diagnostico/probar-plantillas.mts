/**
 * Sonda de Plantillas contables sobre una COPIA de mercaboy con los permisos de producción de
 * erp_node más sql/2026-12-06_contabilidad-parametrizacion.sql: crea, renombra, agrega, edita y
 * quita líneas, clona y elimina; comprueba que no se elimina una plantilla con productos y que todo
 * quede en el historial de plantillas y en la auditoría global. Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-plantillas.mts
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
const { PlantillasContablesRepositorio } =
  await import('../../libs/domain/src/contabilidad/plantillas-contables.repositorio.js');
const { PlantillasContablesService } =
  await import('../../libs/domain/src/contabilidad/plantillas-contables.service.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_plantillas';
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
const volcado = join(tmpdir(), `plantillas-${process.pid}.sql`);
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
  const s = new PlantillasContablesService(
    new PlantillasContablesRepositorio(db),
    new TransaccionesLegado(db, pool as never),
    { ahora: () => new Date() } as never,
  );
  const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
  const contar = async (consulta: string) =>
    Number(((await pool.query(consulta)) as unknown as [Array<{ n: number }>])[0][0]?.n);
  const auditoria = () =>
    contar(
      "SELECT COUNT(*) AS n FROM llx_integros_auditoria_cambios WHERE modulo = 'plantillas_contables'",
    );
  const historial = () => contar('SELECT COUNT(*) AS n FROM llx_integros_plantillas_historial');
  const [a0, h0] = [await auditoria(), await historial()];
  const falla = async (nombre: string, f: () => Promise<unknown>) => {
    try {
      await f();
      ok(nombre, false);
    } catch {
      ok(nombre, true);
    }
  };

  const lista = await s.consultar({
    desde: 0,
    cantidad: 1,
    orden: { campo: 'productos', descendente: true },
    filtros: [],
  });
  const usada = lista.filas[0]!;
  ok('listado', lista.total > 0 && usada.productos > 0, `${lista.total} plantillas`);
  const ficha = await s.ficha(usada.id);
  ok('ficha con líneas', ficha.lineas.length === usada.cuentas, `${ficha.lineas.length} líneas`);
  const cat = await s.catalogos();
  ok('catálogos', cat.tiposDocumento.length > 0 && cat.tiposContribuyente.length > 0);
  await falla('no elimina una plantilla con productos', () => s.eliminar(actor, usada.id));

  const cuenta = ficha.lineas.find((l) => l.nombreCuenta)!.cuenta;
  const p = await s.crear(actor, { ref: 'SONDA PLANTILLA' });
  await falla('referencia repetida', () => s.crear(actor, { ref: 'SONDA PLANTILLA' }));
  const r = await s.renombrar(actor, p.id, { ref: 'SONDA PLANTILLA 2' });
  ok('renombrar', r.ref === 'SONDA PLANTILLA 2');
  const conLineas = await s.agregarLineas(actor, p.id, {
    tipoDocumento: 2,
    tiposContribuyente: [2, 3],
    cuenta,
    naturaleza: 'C',
  });
  ok('agregar dos líneas', conLineas.lineas.length === 2);
  await falla('línea repetida', () =>
    s.agregarLineas(actor, p.id, {
      tipoDocumento: 2,
      tiposContribuyente: [2],
      cuenta,
      naturaleza: 'C',
    }),
  );
  const l = conLineas.lineas[0]!;
  const e = await s.editarLinea(actor, p.id, l.id, {
    tipoDocumento: 2,
    tipoContribuyente: l.idTipoContribuyente,
    cuenta,
    naturaleza: 'D',
    idGrupo: cat.grupos[0]!.id,
  });
  ok('editar línea', e.lineas.find((x) => x.id === l.id)?.naturaleza === 'D');
  const q = await s.quitarLinea(actor, p.id, l.id);
  ok('quitar línea', q.lineas.length === 1);
  const clon = await s.clonar(actor, usada.id, { ref: 'SONDA CLON' });
  const conForma = ficha.lineas.filter((x) => x.idFormaPago !== null).length;
  ok(
    'clonar con forma de pago',
    clon.lineas.length === ficha.lineas.length &&
      clon.lineas.filter((x) => x.idFormaPago !== null).length === conForma,
    `${clon.lineas.length} líneas, ${conForma} con forma de pago`,
  );
  await s.eliminar(actor, clon.id);
  await s.eliminar(actor, p.id);
  await falla('eliminar', () => s.ficha(p.id));

  const [a1, h1] = [await auditoria(), await historial()];
  // crear, renombrar, agregar, editar, quitar, clonar, eliminar ×2 = 8 en la auditoría;
  // historial: crear, editar, 2 agregar, editar, quitar, clonar, 2 eliminar = 9.
  ok('auditoría', a1 - a0 === 8, `${a1 - a0} registros`);
  ok('historial', h1 - h0 === 9, `${h1 - h0} registros`);
} catch (e) {
  fallas++;
  console.error('✗ Error:', e);
} finally {
  await pool.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas === 0 ? 'Sonda OK' : `${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
