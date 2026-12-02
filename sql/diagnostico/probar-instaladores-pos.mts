/**
 * Prueba de la subida por partes de los instaladores del POS (InstaladoresPosWebService) en una COPIA
 * de mercaboy y una carpeta de prueba (nunca la publicada): sube el pos.deb real por partes, verifica
 * que el publicado quede idéntico, que el historial y la auditoría se registren, y que un archivo
 * cortado o una parte de tamaño equivocado se rechacen sin tocar el publicado.
 *
 *   ORIGEN=/var/www/<cliente>/apipos/public npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-instaladores-pos.mts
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
const { ActualizacionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/actualizacion-pos-web.repositorio.js');
const { InstaladoresPosWebService, TAMANO_PARTE_INSTALADOR } =
  await import('../../libs/domain/src/pos/instaladores-pos-web.service.js');
const { createHash } = await import('node:crypto');
const { readFileSync, mkdirSync, statSync, writeFileSync } = await import('node:fs');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_instal_php';
const COPIA_ERP = 'mercaboy_prueba_instal_erp';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `instal-${process.pid}.sql`);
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

// La copia PHP no se usa: solo erp-node.
await dbPhp.end();
const ORIGEN = env.ORIGEN ?? '/var/www/erp-mercaboy/apipos/public';
const DESTINO = join(tmpdir(), 'instaladores-prueba');
rmSync(DESTINO, { recursive: true, force: true });
mkdirSync(DESTINO, { recursive: true });
const deb = readFileSync(join(ORIGEN, 'pos.deb'));
const huella = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const servicio = new InstaladoresPosWebService(
  new ActualizacionPosWebRepositorio(dbErp),
  new ConfiguracionPosWebRepositorio(),
  new ConstantesService(new ConstantesRepositorio(dbErp), { dolibarrInstanceKey: '' } as never),
  new TransaccionesLegado(dbErp, dbErpPool as never),
  { carpetaInstaladoresPos: DESTINO } as never,
  new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const subir = async (b: Buffer, nombre = 'pos.deb', tamanoDeclarado = b.length) => {
  const s = await servicio.iniciar(admin, 'deb', { nombre, tamano: tamanoDeclarado });
  for (let i = 0; i < s.partes; i++) {
    const parte = b.subarray(i * TAMANO_PARTE_INSTALADOR, (i + 1) * TAMANO_PARTE_INSTALADOR);
    await servicio.parte(admin, s.id, i, { buffer: Buffer.from(parte), size: parte.length });
  }
  return servicio.terminar(admin, s.id);
};
const error = async (f: () => Promise<unknown>) => {
  try {
    await f();
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};

let fallos = 0;
const ver = (nombre: string, ok: boolean, detalle = '') => {
  console.log(`  ${ok ? 'bien ' : 'FALLA'}  ${nombre}${detalle ? ` — ${detalle}` : ''}`);
  if (!ok) fallos++;
};

const r1 = await error(() => subir(deb));
const publicado = readFileSync(join(DESTINO, 'pos.deb'));
ver('subir el pos.deb real por partes', r1 === 'aceptada', r1);
ver('el publicado es idéntico al original', huella(publicado) === huella(deb));
ver('permisos 755', (statSync(join(DESTINO, 'pos.deb')).mode & 0o777) === 0o755);
const hist = (
  await q(
    dbErpPool,
    'SELECT archivos FROM llx_integrospos_actualizaciones_historial ORDER BY rowid DESC LIMIT 1',
  )
)[0];
ver(
  'historial con el instalador reemplazado',
  hist?.archivos === 'Paquete Linux (.deb)',
  String(hist?.archivos),
);
const aud = (
  await q(
    dbErpPool,
    "SELECT cambios FROM llx_integros_auditoria_cambios WHERE modulo = 'config_pos' ORDER BY rowid DESC LIMIT 1",
  )
)[0];
ver('auditoría del instalador', String(aud?.cambios ?? '').includes('instalador_pos.deb'));

const cortado = deb.subarray(0, 3_000_000);
const r2 = await error(() => subir(Buffer.from(cortado)));
ver('un .deb cortado se rechaza', r2.startsWith('rechazada') && r2.includes('incompleto'), r2);
ver(
  'el publicado no cambia tras el rechazo',
  huella(readFileSync(join(DESTINO, 'pos.deb'))) === huella(deb),
);
const r3 = await error(() =>
  servicio.iniciar(admin, 'deb', { nombre: 'pos.exe', tamano: deb.length }),
);
ver('extensión equivocada', r3.startsWith('rechazada'), r3);
const r4 = await error(async () => {
  const s = await servicio.iniciar(admin, 'deb', { nombre: 'pos.deb', tamano: deb.length });
  await servicio.parte(admin, s.id, 0, { buffer: Buffer.alloc(10), size: 10 });
});
ver('parte de tamaño equivocado', r4.startsWith('rechazada'), r4);
const r5 = await error(async () => {
  const s = await servicio.iniciar(admin, 'deb', { nombre: 'pos.deb', tamano: deb.length });
  return servicio.terminar(admin, s.id);
});
ver(
  'terminar sin todas las partes',
  r5.startsWith('rechazada') && r5.includes('Faltan partes'),
  r5,
);
writeFileSync(join(DESTINO, 'nota.txt'), 'carpeta de prueba');
await dbErpPool.end();
rmSync(DESTINO, { recursive: true, force: true });
console.log(fallos === 0 ? '\nTodo bien.' : `\n${fallos} fallas.`);
process.exit(fallos === 0 ? 0 : 1);
