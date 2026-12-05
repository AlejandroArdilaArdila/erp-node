/**
 * Comparador de Bold: integros (php/bold-copia.php, el código real de bold.php, un guardado
 * por proceso) contra erp-node (BoldWebService), cada uno en su COPIA de mercaboy. Compara la fila de
 * llx_integrospos_bold_config (llaves descifradas: el texto cifrado cambia con cada IV) y las
 * filas nuevas de la auditoría global. Sin llamadas a la API de Bold.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bold.mts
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
const { WompiWebRepositorio } = await import('../../libs/domain/src/pos/wompi-web.repositorio.js');
const { BoldWebRepositorio } = await import('../../libs/domain/src/pos/bold-web.repositorio.js');
const { BoldWebService } = await import('../../libs/domain/src/pos/bold-web.service.js');
const { descifrarDolibarr } = await import('../../libs/dolibarr/src/crypt/dolibarr-crypt.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_bold_php';
const COPIA_ERP = 'mercaboy_prueba_bold_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `bold-${process.pid}.sql`);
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
const CLAVE = env.DOLIBARR_INSTANCE_KEY ?? '';

interface Op {
  nombre: string;
  datos: Record<string, string | boolean>;
  esperada?: string;
}
const base = {
  ambiente: 'pruebas',
  activo: true,
  metodo_pago: '',
  user_email: 'cajero@ejemplo.co',
  terminal_model: 'N86',
  terminal_serial: 'SN123',
  identidadDatafono: 'id_datafono_1',
  secretaDatafono: 'sec_datafono_1',
  identidadBoton: 'id_boton_1',
  secretaBoton: 'sec_boton_1',
  identidadPagos: 'id_pagos_1',
  secretaPagos: 'sec_pagos_1',
  quitarDatafono: false,
  quitarBoton: false,
  quitarPagos: false,
  impresion_modo: 'BOTON',
  impresion_tamano_qr: '3',
  impresion_lineas_arriba: '3',
  impresion_lineas_final: '3',
  impresion_mostrar_cliente: true,
  impresion_mostrar_total: true,
  impresion_texto_pie: '',
};
const sinSecretas = {
  identidadDatafono: '',
  secretaDatafono: '',
  secretaBoton: '',
  identidadPagos: '',
  secretaPagos: '',
};
const OPS: Op[] = [
  { nombre: 'todas las llaves, activo, pruebas', datos: base },
  {
    nombre: 'llaves vacías (se conservan), QR Bold e impresión automática',
    datos: {
      ...base,
      ...sinSecretas,
      metodo_pago: 'PAY_BY_QR_BOLD',
      impresion_modo: 'AUTO',
      impresion_texto_pie: 'Gracias',
    },
  },
  { nombre: 'correo inválido', datos: { ...base, ...sinSecretas, user_email: 'no-es-correo' } },
  { nombre: 'datáfono sin serial', datos: { ...base, ...sinSecretas, terminal_serial: '' } },
  {
    nombre: 'quitar las llaves del datáfono y de pagos (queda el botón)',
    datos: { ...base, ...sinSecretas, quitarDatafono: true, quitarPagos: true },
  },
  {
    nombre: 'producción con el botón (la llave secreta guardada se conserva)',
    datos: {
      ...base,
      ...sinSecretas,
      ambiente: 'produccion',
      quitarDatafono: true,
      quitarPagos: true,
      quitarBoton: false,
      identidadBoton: 'id_boton_2',
    },
  },
  {
    nombre: 'quitar todo y desactivar',
    datos: {
      ...base,
      ...sinSecretas,
      quitarDatafono: true,
      quitarPagos: true,
      quitarBoton: true,
      activo: false,
    },
  },
  { nombre: 'activo sin ninguna llave', datos: { ...base, ...sinSecretas, identidadBoton: '' } },
  { nombre: 'tamaño del QR fuera de rango', datos: { ...base, impresion_tamano_qr: '2' } },
];

const aPost = (d: Op['datos']) => ({
  ambiente: d.ambiente,
  activo: d.activo ? '1' : '0',
  metodo_pago: d.metodo_pago,
  user_email: d.user_email,
  terminal_model: d.terminal_model,
  terminal_serial: d.terminal_serial,
  llave_identidad_datafono: d.identidadDatafono,
  llave_secreta_datafono: d.secretaDatafono,
  llave_identidad_boton: d.identidadBoton,
  llave_secreta_boton: d.secretaBoton,
  llave_identidad_pagos: d.identidadPagos,
  llave_secreta_pagos: d.secretaPagos,
  quitar_datafono: d.quitarDatafono ? '1' : '0',
  quitar_boton: d.quitarBoton ? '1' : '0',
  quitar_pagos: d.quitarPagos ? '1' : '0',
  impresion_modo: d.impresion_modo,
  impresion_tamano_qr: d.impresion_tamano_qr,
  impresion_lineas_arriba: d.impresion_lineas_arriba,
  impresion_lineas_final: d.impresion_lineas_final,
  impresion_mostrar_cliente: d.impresion_mostrar_cliente ? '1' : '0',
  impresion_mostrar_total: d.impresion_mostrar_total ? '1' : '0',
  impresion_texto_pie: d.impresion_texto_pie,
});

const php = (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/bold-copia.php'], {
    env: {
      ...env,
      COPIA: COPIA_PHP,
      OPERACION: JSON.stringify({ action: 'update', post: aPost(o.datos) }),
    },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}${r.stdout.toString()}`);
  const linea = r.stdout.toString().trim().split('\n').pop() ?? '';
  if (!linea.startsWith('{')) return 'aceptada';
  const s = JSON.parse(linea) as { ok: boolean; msg: string };
  return s.ok ? 'aceptada' : `rechazada: ${s.msg}`;
};

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new BoldWebService(
  new BoldWebRepositorio(dbErp),
  new WompiWebRepositorio(dbErp),
  new ConfiguracionPosWebRepositorio(),
  new ConstantesService(new ConstantesRepositorio(dbErp), { dolibarrInstanceKey: CLAVE } as never),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  { dolibarrInstanceKey: CLAVE } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const erp = async (o: Op) => {
  try {
    await servicio.guardar(admin, o.datos);
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

const estado = async (db: ReturnType<typeof pool>) => ({
  fila: (await q(db, 'SELECT * FROM llx_integrospos_bold_config ORDER BY rowid')).map(
    ({ date_creation: _a, tms: _b, ...r }) => {
      const d = (k: string) => descifrarDolibarr(r[k] as string | null, CLAVE);
      return {
        ...r,
        llave_identidad_datafono: d('llave_identidad_datafono'),
        llave_secreta_datafono: d('llave_secreta_datafono'),
        llave_secreta_boton: d('llave_secreta_boton'),
        llave_identidad_pagos: d('llave_identidad_pagos'),
        llave_secreta_pagos: d('llave_secreta_pagos'),
      };
    },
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
