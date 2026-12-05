/**
 * Comparador de Wompi / NEQUI: integros (php/wompi-copia.php, el código real de wompi.php, un guardado
 * por proceso) contra erp-node (WompiWebService), cada uno en su COPIA de mercaboy. Compara la fila de
 * llx_integrospos_wompi_config (secretos descifrados: el texto cifrado cambia con cada IV) y las
 * filas nuevas de la auditoría global. Sin imagen del QR (la cubre la prueba unitaria).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-wompi.mts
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
const { WompiWebService } = await import('../../libs/domain/src/pos/wompi-web.service.js');
const { descifrarDolibarr } = await import('../../libs/dolibarr/src/crypt/dolibarr-crypt.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_wompi_php';
const COPIA_ERP = 'mercaboy_prueba_wompi_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `wompi-${process.pid}.sql`);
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
  ambiente: 'sandbox',
  activo: true,
  llavePublica: 'pub_test_AAA111',
  llavePrivada: 'prv_test_BBB222',
  secretoEventos: 'test_events_CCC333',
  secretoIntegridad: 'test_integrity_DDD444',
  modo_qr: 'DINAMICO',
  tolerancia_qr_fijo: '2',
  impresion_modo: 'BOTON',
  impresion_tamano_qr: '3',
  impresion_lineas_arriba: '3',
  impresion_lineas_final: '3',
  impresion_mostrar_cliente: true,
  impresion_mostrar_total: true,
  impresion_texto_pie: '',
  qrFijoTexto: '',
  qrFijoQuitar: false,
};
const sinSecretos = { llavePrivada: '', secretoEventos: '', secretoIntegridad: '' };
const OPS: Op[] = [
  { nombre: 'llaves de sandbox nuevas, activo', datos: base },
  {
    nombre: 'secretos vacíos (se conservan), impresión automática y pie',
    datos: {
      ...base,
      ...sinSecretos,
      impresion_modo: 'AUTO',
      impresion_texto_pie: 'Gracias <b>por</b> su compra',
      impresion_lineas_final: '',
    },
  },
  {
    nombre: 'llaves de sandbox en ambiente de producción',
    datos: { ...base, ...sinSecretos, ambiente: 'produccion' },
  },
  { nombre: 'QR fijo sin imagen ni texto', datos: { ...base, ...sinSecretos, modo_qr: 'FIJO' } },
  {
    nombre: 'QR fijo con texto y tolerancia 5',
    datos: {
      ...base,
      ...sinSecretos,
      modo_qr: 'FIJO',
      qrFijoTexto: 'https://qr.ejemplo/123',
      tolerancia_qr_fijo: '5',
    },
  },
  {
    nombre: 'tamaño del QR fuera de rango',
    datos: { ...base, ...sinSecretos, impresion_tamano_qr: '9' },
  },
  {
    nombre: 'quitar el QR guardado y volver a dinámico, inactivo',
    datos: { ...base, ...sinSecretos, qrFijoQuitar: true, activo: false },
  },
  {
    nombre: 'producción con llaves de producción',
    datos: {
      ...base,
      ambiente: 'produccion',
      llavePublica: 'pub_prod_X1',
      llavePrivada: 'prv_prod_X2',
      secretoEventos: 'prod_events_X3',
      secretoIntegridad: 'prod_integrity_X4',
    },
  },
];

const aPost = (d: Op['datos']) => ({
  ambiente: d.ambiente,
  activo: d.activo ? '1' : '0',
  llave_publica: d.llavePublica,
  llave_privada: d.llavePrivada,
  secreto_eventos: d.secretoEventos,
  secreto_integridad: d.secretoIntegridad,
  modo_qr: d.modo_qr,
  tolerancia_qr_fijo: d.tolerancia_qr_fijo,
  impresion_modo: d.impresion_modo,
  impresion_tamano_qr: d.impresion_tamano_qr,
  impresion_lineas_arriba: d.impresion_lineas_arriba,
  impresion_lineas_final: d.impresion_lineas_final,
  impresion_mostrar_cliente: d.impresion_mostrar_cliente ? '1' : '0',
  impresion_mostrar_total: d.impresion_mostrar_total ? '1' : '0',
  impresion_texto_pie: d.impresion_texto_pie,
  qr_fijo_texto: d.qrFijoTexto,
  qr_fijo_quitar: d.qrFijoQuitar ? '1' : '0',
});

const php = (o: Op) => {
  const r = spawnSync('php83', ['sql/diagnostico/php/wompi-copia.php'], {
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
const servicio = new WompiWebService(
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
  fila: (await q(db, 'SELECT * FROM llx_integrospos_wompi_config ORDER BY rowid')).map(
    ({ date_creation: _a, tms: _b, ...r }) => ({
      ...r,
      llave_privada: descifrarDolibarr(r.llave_privada as string | null, CLAVE),
      secreto_eventos: descifrarDolibarr(r.secreto_eventos as string | null, CLAVE),
      secreto_integridad: descifrarDolibarr(r.secreto_integridad as string | null, CLAVE),
    }),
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
