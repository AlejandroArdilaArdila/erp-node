/**
 * Comparador del lector biométrico de Control de tiempo: la lógica de
 * custom/integrostime/dispositivo_list_ajax.php con la clase real IntegrosTimeDispositivo (por
 * php/tiempo-lector-copia.php) contra erp-node (LectorService), cada uno en su COPIA y erp-node
 * con los permisos de producción más los scripts de Control de tiempo y
 * sql/2026-12-10_tiempo-lector.sql. Cada uno con su carpeta de documentos temporal (fotos).
 *
 * Vincular (automático, con número, repetido), sincronizar (con la foto guardada), huella, PIN y
 * administrador, desvincular (sin sincronizar y sincronizado), los listados y las filas guardadas.
 * Nada habla con un lector: los comandos solo quedan en la cola de la copia.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tiempo-lector.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { mkdirSync, rmSync, writeFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const sharp = (await import('sharp')).default;
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { LectorRepositorio } =
  await import('../../libs/domain/src/control-tiempo/lector.repositorio.js');
const { LectorService } = await import('../../libs/domain/src/control-tiempo/lector.service.js');
const { FotosLector } =
  await import('../../libs/domain/src/control-tiempo/lector-fotos.archivos.js');
const { RegistrosTiempoRepositorio } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.repositorio.js');
const { RegistrosTiempoService } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_lector_php';
const COPIA_ERP = 'mercaboy_prueba_lector_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `lector-${process.pid}.sql`);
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
const previos = [
  'sql/2026-12-10_tiempo-registros.sql',
  'sql/2026-12-10_tiempo-marcar.sql',
  'sql/2026-12-10_tiempo-horas-extra.sql',
];
const conScript = env.SIN_SCRIPT ? previos : [...previos, 'sql/2026-12-10_tiempo-lector.sql'];
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA_ERP, conScript);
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
const DATOS_PHP = join(tmpdir(), `lector-php-${process.pid}`);
const DATOS_ERP = join(tmpdir(), `lector-erp-${process.pid}`);
process.on('exit', () => {
  rmSync(DATOS_PHP, { recursive: true, force: true });
  rmSync(DATOS_ERP, { recursive: true, force: true });
});
const q = async (db: Pool, s: string, p: unknown[] = []) =>
  ((await db.query(s, p)) as unknown as [Filas])[0];

const dbErp = drizzle({ client: dbErpServicios, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(dbErp), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(dbErp, dbErpServicios as never);
const servicio = new LectorService(
  new LectorRepositorio(dbErp),
  new FotosLector({ dolibarrDocumentsRoot: DATOS_ERP } as never),
  new RegistrosTiempoService(new RegistrosTiempoRepositorio(dbErp)),
  transacciones,
  { ahora: () => new Date() } as never,
  constantes,
);

const php = (o: Record<string, unknown>): unknown => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tiempo-lector-copia.php',
    ],
    {
      env: { ...env, COPIA: COPIA_PHP, DATOS: DATOS_PHP, OPERACION: JSON.stringify(o) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  return JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? 'null');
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
      `  ~ ${nombre} (ESPERADA: ${esperada})\n      PHP ${ja.slice(0, 3000)}\n      ERP ${jb.slice(0, 3000)}`,
    );
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  }
};

// ── Siembra igual en las dos copias.
const libres = (
  await q(
    dbPhp,
    `SELECT rowid FROM llx_user WHERE statut = 1 AND employee = 1 AND rowid > 1 ORDER BY rowid LIMIT 4`,
  )
).map((f) => Number(f.rowid));
if (libres.length < 4) throw new Error('Faltan empleados activos en el origen');
const [A, B, C, D] = libres as [number, number, number, number];
for (const db of [dbPhp, dbErpAdmin]) {
  await q(db, `DELETE FROM llx_integrostime_dispositivo_empleado`);
  await q(db, `DELETE FROM llx_integrostime_dispositivo_comando`);
  await q(db, `ALTER TABLE llx_integrostime_dispositivo_comando AUTO_INCREMENT = 1`);
}
// Foto ya guardada de A (subida antes o traída del lector).
const fotoA = await sharp({
  create: { width: 80, height: 80, channels: 3, background: '#a0a0a0' },
})
  .jpeg()
  .toBuffer();
for (const dir of [DATOS_PHP, DATOS_ERP]) {
  mkdirSync(join(dir, 'integrostime', 'rostros'), { recursive: true });
  writeFileSync(join(dir, 'integrostime', 'rostros', `${A}.jpg`), fotoA);
}

const actor = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 } as never;
const erp = async (f: () => Promise<unknown>): Promise<Record<string, unknown>> => {
  try {
    return { ok: true, ...((await f()) as Record<string, unknown>) };
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (r?.error) return { ok: false, error: r.error };
    throw e;
  }
};
const soloError = (r: unknown) => {
  const o = r as Record<string, unknown>;
  return o.ok ? { ok: true } : { ok: false, error: o.error };
};

console.log(`Empleados: ${A}, ${B}, ${C}, ${D}`);
console.log('\nVincular');
const vincular = async (nombre: string, u: number, numero: string, esperada?: string) => {
  const p = php({ accion: 'guardar_mapeo', fk_user: u, employee_no: numero }) as Record<
    string,
    unknown
  >;
  const e = await erp(() => servicio.vincular(actor, u, { numero }));
  comparar(
    nombre,
    p.ok ? { ok: true, numero: p.employee_no } : soloError(p),
    e.ok ? { ok: true, numero: e.numero } : soloError(e),
    esperada,
  );
};
await vincular('Automático (el primero)', A, '');
await vincular('Número repetido', B, '1');
await vincular('Automático (el siguiente)', B, '');
await vincular('Con número', C, '50');
await vincular(
  'Número con espacios y símbolos',
  D,
  '7 OR 1',
  'erp-node solo acepta letras y números',
);
// El PHP vinculó a D con "7 OR 1": se quita para seguir comparando lo mismo.
await q(dbPhp, `DELETE FROM llx_integrostime_dispositivo_empleado WHERE fk_user = ?`, [D]);

console.log('\nComandos');
const sync = async (nombre: string, u: number, esperada?: string) =>
  comparar(
    nombre,
    soloError(php({ accion: 'crear_comando', fk_user: u, tipo: 'sync_usuario' })),
    soloError(await erp(() => servicio.sincronizar(actor, u))),
    esperada,
  );
await sync('Sincronizar (con la foto guardada)', A);
await sync(
  'Sincronizar sin número',
  D,
  'el ERP actual encolaba la sincronización sin employeeNo; erp-node la rechaza',
);
// Se quita ese comando del PHP para seguir comparando la misma cola.
await q(
  dbPhp,
  `DELETE FROM llx_integrostime_dispositivo_comando WHERE fk_user = ? AND tipo = 'sync_usuario'`,
  [D],
);
await q(dbPhp, `ALTER TABLE llx_integrostime_dispositivo_comando AUTO_INCREMENT = 1`);
comparar(
  'Enrolar huella (dedo 2)',
  soloError(php({ accion: 'crear_comando', fk_user: B, tipo: 'enroll_huella', fingerPrintID: 2 })),
  soloError(await erp(() => servicio.huella(actor, B, { dedo: 2 }))),
);
comparar(
  'Huella sin número',
  soloError(php({ accion: 'crear_comando', fk_user: D, tipo: 'enroll_huella' })),
  soloError(await erp(() => servicio.huella(actor, D, {}))),
);
// Cambiar PIN y administrador: el ERP actual guarda y luego encola la sincronización.
const pinPhp = php({
  accion: 'guardar_mapeo',
  fk_user: A,
  employee_no: '1',
  pin: '4321',
  es_admin: 1,
}) as Record<string, unknown>;
if (pinPhp.ok) php({ accion: 'crear_comando', fk_user: A, tipo: 'sync_usuario' });
comparar(
  'PIN y administrador, y sincroniza',
  soloError(pinPhp),
  soloError(await erp(() => servicio.acceso(actor, A, { pin: '4321', esAdmin: true }))),
);
comparar(
  'PIN inválido',
  soloError(php({ accion: 'guardar_mapeo', fk_user: A, employee_no: '1', pin: '12' })),
  soloError(await erp(() => servicio.acceso(actor, A, { pin: '12' }))),
);

console.log('\nDesvincular');
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `UPDATE llx_integrostime_dispositivo_empleado SET sincronizado = 1 WHERE fk_user = ?`,
    [C],
  );
}
comparar(
  'Cambiar el número de quien ya está en el lector',
  soloError(php({ accion: 'guardar_mapeo', fk_user: C, employee_no: '51' })),
  soloError(await erp(() => servicio.vincular(actor, C, { numero: '51' }))),
  'el ERP actual lo cambiaba y el lector se quedaba con el número viejo',
);
// El PHP quedó con 51: se vuelve a 50 para seguir comparando lo mismo.
await q(
  dbPhp,
  `UPDATE llx_integrostime_dispositivo_empleado SET employee_no = '50' WHERE fk_user = ?`,
  [C],
);
const desvincular = async (nombre: string, u: number) => {
  const p = php({ accion: 'eliminar_mapeo', fk_user: u }) as Record<string, unknown>;
  const e = await erp(() => servicio.desvincular(actor, u));
  comparar(
    nombre,
    p.ok ? { ok: true, mensaje: p.message } : soloError(p),
    e.ok ? { ok: true, mensaje: e.mensaje } : soloError(e),
  );
};
await desvincular('Sin sincronizar: se borra', B);
await desvincular('Sincronizado: se encola el borrado', C);
await desvincular('Sin datos del lector', D);

console.log('\nListados y filas');
const empleadosPhp = (php({ accion: 'empleados' }) as Array<Record<string, unknown>>).map((e) => ({
  id: Number(e.fk_user),
  numero: e.employee_no,
  sincronizado: Number(e.sincronizado) === 1,
  huella: Number(e.tiene_huella) === 1,
  rostro: Number(e.tiene_rostro) === 1,
  admin: Number(e.es_admin) === 1,
  pin: e.pin !== '',
  foto: e.tiene_foto,
}));
const empleadosErp = (await servicio.listado(1)).empleados.map((e) => ({
  id: e.idUsuario,
  numero: e.numero,
  sincronizado: e.sincronizado,
  huella: e.tieneHuella,
  rostro: e.tieneRostro,
  admin: e.esAdmin,
  pin: e.tienePin,
  foto: e.tieneFoto,
}));
comparar('Empleados del lector', empleadosPhp, empleadosErp);
const comandosPhp = (php({ accion: 'comandos', limit: 50 }) as Array<Record<string, unknown>>).map(
  (c) => ({
    id: Number(c.rowid),
    tipo: c.tipo,
    usuario: Number(c.fk_user),
    numero: c.employee_no,
    estado: c.estado,
  }),
);
const comandosErp = (await servicio.comandos(50)).map((c) => ({
  id: c.id,
  tipo: c.tipo,
  usuario: c.idUsuario,
  numero: c.numero,
  estado: c.estado,
}));
// El ERP actual ordena solo por fecha; erp-node desempata por número (mismo segundo).
const porId = (a: { id: number }, b: { id: number }) => b.id - a.id;
comparar('Comandos recientes', [...comandosPhp].sort(porId), [...comandosErp].sort(porId));
const mapeos = async (db: Pool) =>
  q(
    db,
    `SELECT fk_user, employee_no, sincronizado, tiene_huella, tiene_rostro, status, es_admin, pin, fk_user_creat
     FROM llx_integrostime_dispositivo_empleado ORDER BY fk_user`,
  );
comparar('Vínculos guardados', await mapeos(dbPhp), await mapeos(dbErpAdmin));
const cola = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT tipo, fk_user, employee_no, parametros, estado, fk_user_creat
       FROM llx_integrostime_dispositivo_comando ORDER BY rowid`,
    )
  ).map((c) => ({ ...c, parametros: JSON.parse(String(c.parametros)) }));
const colaPhp = await cola(dbPhp);
const colaErp = await cola(dbErpAdmin);
comparar('Cola de comandos: cantidad', colaPhp.length, colaErp.length);
colaPhp.forEach((c, i) =>
  comparar(`Cola de comandos: #${i + 1} ${String(c.tipo)} (parámetros incluidos)`, c, colaErp[i]),
);

console.log(
  `\n${iguales + diferencias + esperadas} comparaciones: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`,
);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
