/**
 * Configuración de la grilla de Compras sugeridas (etapa 3a) sobre una COPIA de mercaboy, con los
 * permisos de producción de erp_node: guardar la fuente del precio y el IVA del negociado deja las
 * constantes de la entidad y la auditoría compras_sugeridas_config de integros; sin cambios no
 * audita; las opciones ya traen la fuente nueva. Borra la copia al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-configuracion-sugeridas.mts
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
const { ComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/compras-sugeridas.repositorio.js');
const { ConfiguracionComprasSugeridasService } =
  await import('../../libs/domain/src/compras/configuracion-compras-sugeridas.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_cfgsug';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `cfgsug-${process.pid}.sql`);
const mysql = (s: string) =>
  execFileSync('mysql', [...mysqlArgs, COPIA, '-N', '-e', s], { env: mysqlEnv })
    .toString()
    .trim();
let fallos = 0;
const revisar = (nombre: string, bien: boolean, detalle = '') => {
  console.log(`  ${bien ? 'bien ' : 'FALLA'} ${nombre}${detalle ? `: ${detalle}` : ''}`);
  if (!bien) fallos++;
};
try {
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

  const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
  const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
  const pool = createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: limitado.usuario,
    password: limitado.clave,
    database: COPIA,
    dateStrings: true,
    timezone: 'local',
  });
  try {
    const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
    const constantes = new ConstantesService(new ConstantesRepositorio(db), {
      dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
    } as never);
    const servicio = new ConfiguracionComprasSugeridasService(
      new ComprasSugeridasRepositorio(db),
      constantes,
      new TransaccionesLegado(db, pool as never),
      new Reloj(),
    );
    const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
    const desde = Number(
      mysql('SELECT COALESCE(MAX(rowid), 0) FROM llx_integros_auditoria_cambios'),
    );
    const r = await servicio.guardar(
      actor,
      { fuente: 'ultima_factura', negociadoConIva: true },
      () => true,
    );
    revisar('responde la configuración nueva', r.fuente === 'ultima_factura' && r.negociadoConIva);
    revisar(
      'constantes de la entidad',
      mysql(
        "SELECT CONCAT(name, '=', value) FROM llx_const WHERE entity = 1 AND name LIKE 'INTEGROS_COMPRAS_SUGERIDAS_%' ORDER BY name",
      ) ===
        'INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA=1\nINTEGROS_COMPRAS_SUGERIDAS_PRECIO=ultima_factura',
    );
    const audit = mysql(
      `SELECT CONCAT(modulo, '|', card, '|', elementtype, '|', fk_element, '|', COALESCE(fk_actioncomm, 'NULL'), '|', cambios)
       FROM llx_integros_auditoria_cambios WHERE rowid > ${desde}`,
    );
    revisar(
      'auditoría compras_sugeridas_config',
      audit ===
        'compras_sugeridas_config|/custom/integros/src/commande/comprasSugeridas.php#configuracion|compras_sugeridas_config|1|NULL|' +
          JSON.stringify([
            {
              campo: 'precio_compra',
              etiqueta: 'Precio de compra',
              antes: 'Costo promedio (PMP)',
              despues: 'Última factura de compra',
            },
            {
              campo: 'precio_neg_con_iva',
              etiqueta: 'Precio negociado con IVA incluido',
              antes: 'No',
              despues: 'Sí',
            },
          ]),
      audit,
    );
    await servicio.guardar(actor, { fuente: 'ultima_factura' }, () => true);
    revisar(
      'sin cambios no audita',
      Number(
        mysql(`SELECT COUNT(*) FROM llx_integros_auditoria_cambios WHERE rowid > ${desde}`),
      ) === 1,
    );
  } finally {
    await pool.end();
    borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  }
} finally {
  rmSync(volcado, { force: true });
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
    env: mysqlEnv,
  });
}
console.log(fallos === 0 ? '\nTodo bien.' : `\n${fallos} fallas.`);
process.exit(fallos === 0 ? 0 : 1);
