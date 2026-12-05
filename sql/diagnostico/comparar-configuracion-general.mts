/**
 * Comparador de Configuración general: integros (php/configuracion-general-copia.php, IntegrosconfApi
 * real, una sección por proceso) contra erp-node (ConfiguracionGeneralWebService), cada uno en su COPIA
 * de mercaboy. Compara las constantes de la configuración general y las filas nuevas de la auditoría
 * config_integros. Las correcciones se marcan ESPERADA.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-configuracion-general.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConfiguracionGeneralWebRepositorio } =
  await import('../../libs/domain/src/configuracion/configuracion-general-web.repositorio.js');
const { ConfiguracionGeneralWebService } =
  await import('../../libs/domain/src/configuracion/configuracion-general-web.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_confgral_php';
const COPIA_ERP = 'mercaboy_prueba_confgral_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `confgral-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const copia of [COPIA_PHP, COPIA_ERP]) {
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${copia}; CREATE DATABASE ${copia} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${copia} < ${volcado}`], {
    env: mysqlEnv,
  });
}
rmSync(volcado);

const pool = (database: string) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
    database,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
const dbPhp = pool(COPIA_PHP);
const dbErpPool = pool(COPIA_ERP);
const q = async (db: ReturnType<typeof pool>, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

// ---------------------------------------------------------------- datos (iguales en las dos)
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);

interface Op {
  nombre: string;
  metodo: 'saveConfEmpresa' | 'saveConfRepresentante' | 'saveConfContador' | 'saveConfRevisor';
  seccion: 'empresa' | 'representante' | 'contador' | 'revisor';
  datos: Record<string, unknown>;
  esperada?: string;
}
const empresa = {
  MAIN_INFO_SOCIETE_NOM: 'Mercaboy S.A.S.',
  MAIN_INFO_SOCIETE_ADDRESS: 'Calle 10 # 5-20',
  MAIN_INFO_SOCIETE_TOWN: '329',
  MAIN_INFO_SOCIETE_TEL: '3001234567',
  MAIN_INFO_SOCIETE_FAX: '',
  MAIN_INFO_SOCIETE_MAIL: 'contacto@mercaboy.co',
  MAIN_INFO_SOCIETE_WEB: 'https://mercaboy.co',
  MAIN_INFO_SIRET: 'NIT',
  MAIN_INFO_SIREN: '900123456',
  INTEGROS_CIIU_EMPRESA: ['4721', '1011'],
  MAIN_INFO_CLAS_TRIBUTARIA: '2',
  MAIN_INFO_AUTORETENCION: '2',
  MAIN_INFO_AUTORETENCION_BASE_UVT: '12,5',
  MAIN_INFO_AUTORETEFUENTE: '-1',
  MAIN_INFO_AUTORETEICA: '1',
  MAIN_INFO_COSTCENTER: '0',
  country_id: '70',
  state_id: '246',
};
const OPS: Op[] = [
  {
    nombre: 'empresa: todos los datos',
    metodo: 'saveConfEmpresa',
    seccion: 'empresa',
    datos: empresa,
  },
  {
    nombre: 'empresa: quitar el CIIU principal, sin departamento, base UVT vacía',
    metodo: 'saveConfEmpresa',
    seccion: 'empresa',
    datos: {
      ...empresa,
      INTEGROS_CIIU_EMPRESA: ['4721'],
      state_id: '',
      MAIN_INFO_AUTORETENCION_BASE_UVT: '',
    },
  },
  {
    nombre: 'empresa: otra ciudad y España',
    metodo: 'saveConfEmpresa',
    seccion: 'empresa',
    datos: { ...empresa, MAIN_INFO_SOCIETE_TOWN: '169', country_id: '4', state_id: '' },
  },
  {
    nombre: 'representante legal',
    metodo: 'saveConfRepresentante',
    seccion: 'representante',
    datos: {
      MAIN_INFO_NOMBRE_RP: 'Ana Pérez',
      MAIN_INFO_TIPO_DOC_RP: 'CC',
      MAIN_INFO_DOCUMENTO_RP: '52123456',
      MAIN_INFO_TELEFONO_RP: '3105551111',
    },
  },
  {
    nombre: 'contador',
    metodo: 'saveConfContador',
    seccion: 'contador',
    datos: {
      MAIN_INFO_ACCOUNTANT_NAME: 'Luis Gómez',
      MAIN_INFO_ACCOUNTANT_TYPE_DOC: 'CC',
      MMAIN_INFO_ACCOUNTANT_DOC: '80123456',
      MAIN_INFO_ACCOUNTANT_CODE: 'TP-123',
      MAIN_INFO_ACCOUNTANT_ADDRESS: 'Cra 7 # 1-1',
      MAIN_INFO_ACCOUNTANT_TOWN: 'Tunja',
      MAIN_INFO_ACCOUNTANT_PHONE: '3000000000',
      MAIN_INFO_ACCOUNTANT_MAIL: 'contador@ejemplo.co',
      country_id: '70',
      state_id: '244',
    },
  },
  {
    nombre: 'revisor fiscal',
    metodo: 'saveConfRevisor',
    seccion: 'revisor',
    datos: {
      MAIN_INFO_REVISOR_NAME: 'Marta Ruiz',
      MAIN_INFO_REVISOR_TYPE_DOC: 'CE',
      MMAIN_INFO_REVISOR_DOC: 'E-123',
      MAIN_INFO_REVISOR_CARD: 'TP-9',
      MAIN_INFO_REVISOR_ADDRESS: 'Av 1',
      MAIN_INFO_REVISOR_TOWN: 'Medellín',
      MAIN_INFO_REVISOR_PHONE: '',
      MAIN_INFO_REVISOR_MAIL: '',
      country_id: '70',
      state_id: '',
    },
  },
  {
    nombre: 'correo inválido',
    metodo: 'saveConfRepresentante',
    seccion: 'contador',
    datos: {
      MAIN_INFO_ACCOUNTANT_NAME: 'Luis Gómez',
      MAIN_INFO_ACCOUNTANT_MAIL: 'no-es-correo',
      country_id: '70',
    },
    esperada: 'integros guarda cualquier texto como correo; erp-node lo valida',
  },
];

const php = (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/configuracion-general-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      OPERACION: JSON.stringify({
        metodo: o.esperada ? 'saveConfContador' : o.metodo,
        datos: o.datos,
      }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    msg: string;
  };
  return s.ok ? 'aceptada' : `rechazada: ${s.msg}`;
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new ConfiguracionGeneralWebService(
  new ConfiguracionGeneralWebRepositorio(dbErp),
  new ConstantesService(new ConstantesRepositorio(dbErp), { dolibarrInstanceKey: '' } as never),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (o: Op) => {
  try {
    await servicio.guardar(admin, o.seccion, o.datos);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

const estado = async (db: ReturnType<typeof pool>) => ({
  constantes: await q(
    db,
    "SELECT name, value, type, note, entity FROM llx_const WHERE (name LIKE 'MAIN_INFO_%' OR name LIKE 'MMAIN_INFO_%' OR name = 'INTEGROS_CIIU_EMPRESA') ORDER BY name, entity",
  ),
  auditoria: (
    await q(
      db,
      'SELECT modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid',
      [desdeAud],
    )
  ).map((f) => ({ ...f, cambios: JSON.parse(String(f.cambios)) as unknown })),
});

let diferencias = 0;
for (const o of OPS) {
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp);
  const se = await estado(dbErpPool);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p.split(':')[0] === e.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    console.log(`    PHP ${p}\n    ERP ${e}`);
    for (const k of distintos)
      console.log(
        `    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`,
      );
  };
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
  else if (o.esperada) {
    console.log(
      `  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`,
    );
    if (env.DETALLE) detalle();
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}`);
    detalle();
  }
  await dbErpPool.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
  await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
}
await dbPhp.end();
await dbErpPool.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
