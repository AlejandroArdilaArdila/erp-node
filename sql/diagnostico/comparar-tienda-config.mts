/**
 * Comparador de la configuración de la tienda en línea: la página real
 * custom/integrosecommerce/admin/setup.php (action=save, por php/tienda-config-copia.php) contra
 * erp-node (TiendaConfigService), cada uno en su COPIA y erp-node con los permisos de producción.
 *
 * Guardar todo (con clave y sin clave), la clave cifrada se lee igual desde el PHP (como la lee la
 * tarea de sincronización), la dirección con /api/integracion/v1, los rechazos y no administrador.
 * La dirección de la tienda de las copias apunta a 127.0.0.1: nada habla con la tienda real.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tienda-config.mts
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
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { TiendaConfigRepositorio } =
  await import('../../libs/domain/src/tienda-en-linea/tienda-config.repositorio.js');
const { TiendaConfigService } =
  await import('../../libs/domain/src/tienda-en-linea/tienda-config.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_tiendacfg_php';
const COPIA_ERP = 'mercaboy_prueba_tiendacfg_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `tiendacfg-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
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

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const dbPhp = pool(COPIA_PHP);
const dbErpAdmin = pool(COPIA_ERP);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, []);
const dbErpServicios = pool(COPIA_ERP, limitado.usuario, limitado.clave);
let limpio = false;
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [
        ...mysqlArgs,
        '-e',
        `DROP DATABASE IF EXISTS ${COPIA_PHP}; DROP DATABASE IF EXISTS ${COPIA_ERP}`,
      ],
      { env: mysqlEnv },
    );
  }
};
process.on('exit', limpiar);
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const config = new TiendaConfigService(
  new TiendaConfigRepositorio(dbErp),
  constantes,
  transacciones,
  { obtener: () => Promise.reject(new Error('Sin llamadas a la tienda')) } as never,
);

const php = (p: Record<string, unknown>, copia = COPIA_PHP): Record<string, unknown> => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tienda-config-copia.php',
    ],
    { env: { ...env, COPIA: copia, PETICION: JSON.stringify(p) }, maxBuffer: 16 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null') as Record<
    string,
    unknown
  >;
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(
      `  ~ ${nombre} (ESPERADA: ${esperada})\n      PHP ${ja.slice(0, 1500)}\n      ERP ${jb.slice(0, 1500)}`,
    );
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 1500)}\n      ERP ${jb.slice(0, 1500)}`);
  }
};
const erp = async (f: () => Promise<unknown>): Promise<Record<string, unknown>> => {
  try {
    return { ok: true, ...((await f()) as Record<string, unknown>) };
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (r?.error) return { ok: false, error: r.error };
    throw e;
  }
};

const CLAVE = 'INTEGROSECOMMERCE_API_KEY';
const guardadas = async (db: Pool) =>
  q(
    db,
    `SELECT name, value, type, visible, note, entity FROM llx_const
     WHERE name LIKE 'INTEGROSECOMMERCE_%' AND name NOT IN ('${CLAVE}', 'INTEGROSECOMMERCE_ULTIMA_EJECUCION')
     ORDER BY name, entity`,
  );
/** Lo que manda el formulario del ERP actual a partir de los datos de erp-node. */
const formulario = (d: Record<string, unknown>) => {
  const f: Record<string, unknown> = {
    action: 'save',
    INTEGROSECOMMERCE_URL: d.url,
    INTEGROSECOMMERCE_API_KEY: d.clave,
    INTEGROSECOMMERCE_HABILITADO: d.habilitado ? 1 : 0,
    INTEGROSECOMMERCE_PAUSADO: d.pausado ? 1 : 0,
    INTEGROSECOMMERCE_EXIGIR_IMAGEN: d.exigirImagen ? 1 : 0,
    INTEGROSECOMMERCE_CONTROLAR_STOCK: d.controlarStock ? 1 : 0,
    INTEGROSECOMMERCE_CONTACTO_DOC_TERCERO: d.contactoDocTercero ? 1 : 0,
    INTEGROSECOMMERCE_CATEGORIA_RAIZ: d.categoriaRaiz ?? -1,
    INTEGROSECOMMERCE_CATEGORIA_EXCLUIR: d.categoriaExcluir ?? -1,
    INTEGROSECOMMERCE_CATEGORIA_DEFECTO: d.categoriaDefecto,
    INTEGROSECOMMERCE_IVA_CERO: d.ivaCero,
    campos: d.campos,
    bodegas: d.bodegas,
    INTEGROSECOMMERCE_MAX_IMAGENES: d.maxImagenes,
    INTEGROSECOMMERCE_PREFIJO: d.prefijo,
  };
  return f;
};

// ── Punto de partida igual: la tienda de las copias apunta a 127.0.0.1 (nunca a la real).
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `DELETE FROM llx_const WHERE name LIKE 'INTEGROSECOMMERCE_%' AND name <> 'INTEGROSECOMMERCE_ULTIMA_EJECUCION'`,
  );
  await q(db, `UPDATE llx_integrosecommerce_product SET store_id = NULL`);
}
const actor = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 } as never;
const [noAdmin] = (
  await q(dbPhp, `SELECT rowid FROM llx_user WHERE admin = 0 AND statut = 1 ORDER BY rowid LIMIT 1`)
).map((f) => Number(f.rowid));
const actorNoAdmin = { id: noAdmin, login: 'x', nombre: 'x', admin: false, entity: 1 } as never;
const [cat1, cat2] = (
  await q(dbPhp, `SELECT rowid FROM llx_categorie WHERE type = 0 ORDER BY rowid LIMIT 2`)
).map((f) => Number(f.rowid));
const bodegasOrigen = (
  await q(dbPhp, `SELECT rowid FROM llx_entrepot WHERE statut = 1 ORDER BY rowid LIMIT 2`)
).map((f) => Number(f.rowid));

console.log('Guardar todo, con clave');
const datos = {
  url: 'http://127.0.0.1:4399/api/integracion/v1/',
  clave: 'i365_ClaveDePruebaSoloCopias_123456',
  habilitado: true,
  pausado: false,
  categoriaRaiz: cat1 ?? null,
  categoriaExcluir: cat2 ?? null,
  categoriaDefecto: 'por-clasificar',
  campos: ['nombre', 'precio', 'iva', 'stock', 'imagenes'],
  ivaCero: '0',
  bodegas: bodegasOrigen,
  controlarStock: true,
  exigirImagen: true,
  maxImagenes: 3,
  prefijo: 'MB',
  contactoDocTercero: true,
};
const a1 = php({ usuario: 1, post: formulario(datos) });
const b1 = await erp(() => config.guardar(actor, datos));
comparar('Guarda', { ok: a1.guardado, avisos: a1.avisos }, { ok: b1.ok, avisos: b1.avisos });
comparar('Constantes guardadas', await guardadas(dbPhp), await guardadas(dbErpAdmin));
const clavePhp = php({ leer: true }).clave;
comparar(
  'La clave la lee igual la sincronización (EcommerceClient::storedKey)',
  clavePhp,
  php({ leer: true }, COPIA_ERP).clave,
);
comparar('La clave es la escrita', clavePhp === datos.clave, true);
const cifrada = (await q(dbErpAdmin, `SELECT value FROM llx_const WHERE name = '${CLAVE}'`))[0]
  ?.value;
comparar('La clave queda cifrada en la base', String(cifrada).startsWith('dolcrypt:'), true);

console.log('Guardar sin clave y sin categorías ni bodegas');
const sinClave = {
  ...datos,
  clave: '',
  categoriaRaiz: null,
  categoriaExcluir: null,
  bodegas: [],
  campos: [],
  url: 'https://tienda.invalid',
};
const a2 = php({ usuario: 1, post: formulario(sinClave) });
const b2 = await erp(() => config.guardar(actor, sinClave));
comparar('Guarda', a2.guardado, b2.ok);
comparar('Constantes guardadas', await guardadas(dbPhp), await guardadas(dbErpAdmin));
comparar('Clave conservada', php({ leer: true }).clave, php({ leer: true }, COPIA_ERP).clave);

console.log('Clave que no parece de la tienda');
const rara = { ...sinClave, clave: 'abc' };
const a3 = php({ usuario: 1, post: formulario(rara) });
const b3 = await erp(() => config.guardar(actor, rara));
comparar(
  'Avisa y guarda',
  { ok: a3.guardado, avisos: a3.avisos },
  { ok: b3.ok, avisos: b3.avisos },
);
comparar('Clave guardada', php({ leer: true }).clave, php({ leer: true }, COPIA_ERP).clave);

console.log('Rechazos');
const sinEsquema = { ...sinClave, url: 'tienda.co' };
const a4 = php({ usuario: 1, post: formulario(sinEsquema) });
const b4 = await erp(() => config.guardar(actor, sinEsquema));
comparar('Dirección sin https://', { ok: a4.guardado, error: (a4.errores as string[])[0] }, b4);
const prefijoRaro = { ...sinClave, prefijo: 'M B!' };
const a5 = php({ usuario: 1, post: formulario(prefijoRaro) });
const b5 = await erp(() => config.guardar(actor, prefijoRaro));
comparar(
  'Prefijo con espacios y signos',
  { ok: a5.guardado },
  { ok: b5.ok },
  'el ERP actual quitaba en silencio los caracteres (guardaba "MB"); erp-node avisa',
);
php({ usuario: 1, post: formulario(sinClave) });
const imagenes = { ...sinClave, maxImagenes: 25 };
const a6 = php({ usuario: 1, post: formulario(imagenes) });
const b6 = await erp(() => config.guardar(actor, imagenes));
comparar(
  '25 imágenes',
  { ok: a6.guardado },
  { ok: b6.ok },
  'el ERP actual lo cambiaba en silencio por 10; erp-node avisa',
);
php({ usuario: 1, post: formulario(sinClave) });
for (const db of [dbPhp, dbErpAdmin]) {
  await q(db, `UPDATE llx_integrosecommerce_product SET store_id = 1 ORDER BY rowid LIMIT 1`);
}
const otroPrefijo = { ...sinClave, prefijo: 'ERP2' };
const a7 = php({ usuario: 1, post: formulario(otroPrefijo) });
const b7 = await erp(() => config.guardar(actor, otroPrefijo));
comparar(
  'Cambiar el prefijo con productos ya en la tienda',
  { ok: a7.guardado },
  { ok: b7.ok },
  'el ERP actual solo lo advertía en el texto y duplicaba los productos; erp-node no lo deja',
);
php({ usuario: 1, post: formulario(sinClave) });
comparar('Constantes después de los rechazos', await guardadas(dbPhp), await guardadas(dbErpAdmin));

console.log('No administrador');
const a8 = php({ usuario: noAdmin, post: formulario(datos) });
const b8 = await erp(() => config.guardar(actorNoAdmin, datos));
comparar('No guarda', a8.guardado, b8.ok);
comparar('Constantes sin cambios', await guardadas(dbPhp), await guardadas(dbErpAdmin));

console.log(
  `\n${iguales + diferencias + esperadas} comparaciones: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`,
);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
