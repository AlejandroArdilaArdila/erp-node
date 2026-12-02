/**
 * Comparador de Datáfono e Imágenes POS: integros (php/datafono-imagenes-copia.php, un guardado por
 * proceso) contra erp-node (ConfiguracionPosWebService.guardarDatafono e ImagenesPosWebService.subir),
 * cada uno en su COPIA y su carpeta de documentos. Compara las constantes (claves descifradas), los
 * archivos y las filas nuevas de la auditoría (huellas de claves y miniatura base64: ESPERADA).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-datafono-imagenes.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync, mkdirSync } = await import('node:fs');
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
const { ConfiguracionPosWebRepositorio } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.repositorio.js');
const { ConfiguracionPosWebService } =
  await import('../../libs/domain/src/pos/configuracion-pos-web.service.js');
const { ImagenesPosWebService } = await import('../../libs/domain/src/pos/imagenes-pos-web.service.js');
const { descifrarDolibarr } =
  await import('../../libs/dolibarr/src/crypt/dolibarr-crypt.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const CLAVE_INSTANCIA = env.DOLIBARR_INSTANCE_KEY ?? '';
const COPIA_PHP = 'mercaboy_prueba_datafono_php';
const COPIA_ERP = 'mercaboy_prueba_datafono_erp';
const DOCUMENTOS = join(tmpdir(), 'documentos-prueba-datafono');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCUMENTOS, { recursive: true, force: true });
mkdirSync(DOCUMENTOS, { recursive: true });
const volcado = join(tmpdir(), `datafono-${process.pid}.sql`);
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
const DOCS_ERP = join(tmpdir(), 'documentos-prueba-datafono-erp');
rmSync(DOCS_ERP, { recursive: true, force: true });
mkdirSync(DOCS_ERP, { recursive: true });
const { writeFileSync, statSync } = await import('node:fs');
// Un PNG de 1×1 para subir en las dos.
const png = join(tmpdir(), 'logo prueba.png');
writeFileSync(
  png,
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
);
const desdeAud = Number(
  (await q(dbPhp, 'SELECT COALESCE(MAX(rowid), 0) AS m FROM llx_integros_auditoria_cambios'))[0]!.m,
);
const D = 'INTEGROSPOS_DATAFONO_';
interface Op {
  nombre: string;
  datafono?: Record<string, string>;
  imagen?: boolean;
  esperada?: string;
}
const OPS: Op[] = [
  {
    nombre: 'datáfono: URLs, usuario, contraseña, secreto y tiempo',
    datafono: {
      [`${D}URL_TOKEN`]: 'https://tef.example.com/token',
      [`${D}URL_COMPRA`]: 'https://tef.example.com/compra',
      [`${D}URL_CONSULTA`]: 'https://tef.example.com/consulta',
      [`${D}USERNAME`]: 'comercio1',
      [`${D}PASSWORD`]: 'clave-secreta',
      [`${D}CLIENT_ID`]: 'cli-1',
      [`${D}GRANT_TYPE`]: 'password',
      [`${D}CLIENT_SECRET`]: 'sec-123456',
      [`${D}CODIGO_COMERCIO`]: '0001',
      [`${D}METODO_PAGO`]: '48',
      [`${D}TIEMPO_VALIDACION`]: '60',
    },
  },
  {
    nombre: 'datáfono: claves vacías no cambian, otro usuario',
    datafono: {
      [`${D}URL_TOKEN`]: 'https://tef.example.com/token',
      [`${D}URL_COMPRA`]: 'https://tef.example.com/compra',
      [`${D}URL_CONSULTA`]: 'https://tef.example.com/consulta',
      [`${D}USERNAME`]: 'comercio2',
      [`${D}PASSWORD`]: '',
      [`${D}CLIENT_ID`]: 'cli-1',
      [`${D}GRANT_TYPE`]: 'password',
      [`${D}CLIENT_SECRET`]: '',
      [`${D}CODIGO_COMERCIO`]: '0001',
      [`${D}METODO_PAGO`]: '48',
      [`${D}TIEMPO_VALIDACION`]: '60',
    },
    esperada: 'integros reescribe todo (la huella de la contraseña cambia con el IV); erp-node solo el usuario',
  },
  {
    nombre: 'datáfono: URL inválida',
    datafono: { [`${D}URL_COMPRA`]: 'no es una url', [`${D}TIEMPO_VALIDACION`]: 'abc' },
    esperada: 'integros guarda cualquier texto; erp-node lo rechaza',
  },
  { nombre: 'subir el logo', imagen: true, esperada:
      'integros conserva espacios en el nombre (erp-node lo limpia) y además guarda la miniatura en base64 (GD)' },
];

const php = (o: Op) => {
  const op = o.imagen
    ? { op: 'imagen', campo: 'logoImage', archivo: png }
    : { op: 'datafono', post: o.datafono };
  const r = spawnSync('php83', ['sql/diagnostico/php/datafono-imagenes-copia.php'], {
    env: { ...env, COPIA: COPIA_PHP, DOCUMENTOS, OPERACION: JSON.stringify(op) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return 'aceptada';
};
const dbErp = drizzle({ client: dbErpPool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: CLAVE_INSTANCIA,
} as never);
const repo = new ConfiguracionPosWebRepositorio();
const tx = new TransaccionesLegado(dbErp, dbErpPool as never);
const servicio = new ConfiguracionPosWebService(
  constantes, repo, tx, { avisar: () => undefined } as never, {} as never, {} as never, {} as never, {} as never, new Reloj(),
);
const imagenes = new ImagenesPosWebService(
  constantes, repo, tx, { dolibarrDocumentsRoot: DOCS_ERP } as never, new Reloj(),
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const erp = async (o: Op) => {
  try {
    if (o.imagen) {
      const { readFileSync } = await import('node:fs');
      const buffer = readFileSync(png);
      await imagenes.subir(admin, 'logo', { originalname: 'logo prueba.png', buffer, size: buffer.length });
    } else await servicio.guardarDatafono(admin, { valores: o.datafono });
    return 'aceptada';
  } catch (e) {
    return `rechazada: ${(e as { response?: { error?: string } }).response?.error ?? String(e)}`;
  }
};
const estado = async (db: ReturnType<typeof pool>, docs: string) => ({
  constantes: (
    await q(db, "SELECT name, value FROM llx_const WHERE entity = 1 AND (name LIKE 'INTEGROSPOS\\_DATAFONO\\_%' OR name = 'MAIN_INFO_POS_IMAGE_LOGO') ORDER BY name")
  ).map((f) => ({ ...f, value: descifrarDolibarr(String(f.value), CLAVE_INSTANCIA) })),
  archivos: (() => {
    try {
      return statSync(join(docs, 'integrospos/images')).isDirectory()
        ? (spawnSync('ls', [join(docs, 'integrospos/images')]).stdout.toString().trim().split('\n'))
        : [];
    } catch {
      return [];
    }
  })(),
  auditoria: (
    await q(db, 'SELECT modulo, card, elementtype, fk_element, fk_user, cambios FROM llx_integros_auditoria_cambios WHERE rowid > ? ORDER BY rowid', [desdeAud])
  ).map((f) => ({
    ...f,
    cambios: (JSON.parse(String(f.cambios)) as Array<Record<string, string>>)
      .filter((c) => !c.campo.startsWith('img64_'))
      // La hora del archivo: el banco de pruebas PHP corre en UTC (en la web, integros usa la hora local).
      .map((c) => ({ ...c, despues: c.despues.replace(/, \d\d\/\d\d\/\d{4} \d\d:\d\d [AP]M\)$/, ', <fecha>)') }))
      .map((c) =>
        /PASSWORD|SECRET|TOKEN/.test(c.campo)
          ? { ...c, antes: c.antes ? '(oculto)' : '', despues: c.despues ? '(oculto)' : '' }
          : c,
      ),
  })),
});

let diferencias = 0;
for (const o of OPS) {
  const p = php(o);
  const e = await erp(o);
  const sp = await estado(dbPhp, DOCUMENTOS);
  const se = await estado(dbErpPool, DOCS_ERP);
  const distintos = (Object.keys(sp) as Array<keyof typeof sp>).filter(
    (k) => JSON.stringify(sp[k]) !== JSON.stringify(se[k]),
  );
  const igual = p === e.split(':')[0] && distintos.length === 0;
  const detalle = () => {
    for (const k of distintos)
      console.log(`    ${k}\n      PHP ${JSON.stringify(sp[k])}\n      ERP ${JSON.stringify(se[k])}`);
  };
  if (igual) console.log(`  igual      ${o.nombre}: ${e}`);
  else if (o.esperada) {
    console.log(`  ESPERADA   ${o.nombre}: PHP ${p} · ERP ${e} [${distintos.join(', ')}] — ${o.esperada}`);
    if (env.DETALLE) detalle();
  } else {
    diferencias++;
    console.log(`  DIFERENCIA ${o.nombre}: PHP ${p} · ERP ${e}`);
    detalle();
  }
  if (!igual && o.esperada) {
    // Igualar: constantes del datáfono de la copia PHP a la ERP y vaciar la auditoría nueva.
    await dbErpPool.query("DELETE FROM llx_const WHERE entity = 1 AND name LIKE 'INTEGROSPOS\\_DATAFONO\\_%'");
    for (const f of await q(dbPhp, "SELECT name, value FROM llx_const WHERE entity = 1 AND name LIKE 'INTEGROSPOS\\_DATAFONO\\_%'"))
      await dbErpPool.query("INSERT INTO llx_const (name, value, type, visible, note, entity) VALUES (?, ?, 'chaine', 0, '', 1)", [f.name, f.value]);
    await dbErpPool.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
    await dbPhp.query('DELETE FROM llx_integros_auditoria_cambios WHERE rowid > ?', [desdeAud]);
  }
}
await dbPhp.end();
await dbErpPool.end();
console.log(diferencias === 0 ? '\nCero diferencias.' : `\n${diferencias} diferencias.`);
process.exit(diferencias === 0 ? 0 : 1);
