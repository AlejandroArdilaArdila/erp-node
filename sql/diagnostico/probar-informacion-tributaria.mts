/**
 * Sonda de Información tributaria sobre una COPIA de mercaboy con los permisos de producción de
 * erp_node más sql/2026-12-06_contabilidad-parametrizacion.sql: crea, edita y borra UVT, SMMLV,
 * CIIU, actividad ICA, concepto de retención y ReteICA por ciudad, y cambia la periodicidad; revisa
 * que cada cambio quede en la auditoría. Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-informacion-tributaria.mts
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
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { InformacionTributariaRepositorio } =
  await import('../../libs/domain/src/contabilidad/informacion-tributaria.repositorio.js');
const { InformacionTributariaService } =
  await import('../../libs/domain/src/contabilidad/informacion-tributaria.service.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const COPIA = 'mercaboy_prueba_tributaria';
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
const volcado = join(tmpdir(), `tributaria-${process.pid}.sql`);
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
  const constantes = new ConstantesService(new ConstantesRepositorio(db), {
    dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
  } as never);
  const s = new InformacionTributariaService(
    new InformacionTributariaRepositorio(db),
    constantes,
    new TransaccionesLegado(db, pool as never),
    { ahora: () => new Date() },
  );
  const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
  const auditoria = async () =>
    Number(
      (
        (await pool.query(
          "SELECT COUNT(*) AS n FROM llx_integros_auditoria_cambios WHERE modulo = 'config_tributaria'",
        )) as unknown as [Array<{ n: number }>]
      )[0][0]!.n,
    );
  const antes = await auditoria();

  let p = await s.guardarPeriodicidad(actor, { iva: '2', ica: '2' });
  ok('periodicidad', p.periodicidad.iva === '2' && p.periodicidad.ica === '2');

  p = await s.guardarUvt(actor, null, { anio: 2099, valor: 60000 });
  const uvt = p.uvt.find((u) => u.anio === 2099)!;
  p = await s.guardarUvt(actor, uvt.id, { anio: 2099, valor: 61000 });
  ok('UVT crear y editar', p.uvt.find((u) => u.id === uvt.id)?.valor === 61000);
  p = await s.borrarUvt(actor, uvt.id);
  ok('UVT borrar', !p.uvt.some((u) => u.id === uvt.id));

  p = await s.guardarSmmlv(actor, null, { anio: 2099, smmlv: 2000000, auxilioTransporte: 250000 });
  const sm = p.smmlv.find((x) => x.anio === 2099)!;
  ok('SMMLV total', sm.total === 2250000);
  p = await s.borrarSmmlv(actor, sm.id);

  p = await s.guardarCiiu(actor, null, { codigo: '99999', descripcion: 'Sonda', agrupacion: 1 });
  const ci = p.ciiu.find((x) => x.codigo === '99999')!;
  p = await s.guardarCiiu(actor, ci.id, { codigo: '99999', descripcion: 'Sonda 2', agrupacion: 1 });
  ok('CIIU editar', p.ciiu.find((x) => x.id === ci.id)?.descripcion === 'Sonda 2');
  p = await s.borrarCiiu(actor, ci.id);

  p = await s.guardarIca(actor, null, {
    actividad: 'Sonda',
    agrupacion: 999,
    tarifa: 5.5,
    baseImponible: 1000,
    cuentaVenta: '135518',
    cuentaCompra: '23680101',
  });
  const ica = p.ica.find((x) => x.agrupacion === 999)!;
  ok('ICA crear', !!ica && ica.cuentaVenta === '135518');

  p = await s.guardarReteica(actor, null, {
    idCiudad: 169,
    agrupacion: 999,
    tarifa: 9.66,
    baseUvt: '',
    cuentaVenta: '',
  });
  const rc = p.reteica.find((x) => x.agrupacion === 999)!;
  ok('ReteICA crear (base nula)', !!rc && rc.baseUvt === null);
  try {
    await s.borrarIca(actor, ica.id);
    ok('ICA en uso no se borra', false);
  } catch {
    ok('ICA en uso no se borra', true);
  }
  p = await s.borrarReteica(actor, rc.id);
  p = await s.borrarIca(actor, ica.id);
  ok('ICA y ReteICA borrar', !p.ica.some((x) => x.id === ica.id));

  p = await s.guardarRetencion(actor, null, {
    concepto: 'Sonda ReteIVA',
    baseUvt: 10,
    porcentaje: 15,
    cuentaVenta: '23670501',
    cuentaCompra: null,
  });
  const re = p.retenciones.find((x) => x.concepto === 'Sonda ReteIVA')!;
  ok('Retención crear', !!re && re.basePesos === Math.round((p.uvtActual * 10) / 1000) * 1000);
  p = await s.borrarRetencion(actor, re.id);

  const despues = await auditoria();
  ok('auditoría', despues - antes >= 15, `${despues - antes} registros`);
} catch (e) {
  fallas++;
  console.error('✗ Error:', e);
} finally {
  await pool.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
}
console.log(fallas === 0 ? 'Sonda OK' : `${fallas} fallas`);
process.exitCode = fallas === 0 ? 0 : 1;
