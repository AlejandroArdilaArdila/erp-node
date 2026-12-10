/**
 * Comparador de la configuración del lector biométrico de Control de tiempo: el AJAX real
 * custom/integrostime/admin/dispositivo_ajax.php (por php/tiempo-lector-config-copia.php) contra
 * erp-node (LectorConfigService y LectorService.desvincularTodos), cada uno en su COPIA y erp-node
 * con los permisos de producción más los scripts de Control de tiempo.
 *
 * Leer la configuración, guardar la conexión (con y sin clave, la clave cifrada se lee igual desde
 * el PHP), los rechazos (método inválido, solo huella sin sensor, no administrador), las reglas,
 * los mensajes (encolan configurar_prompt), las pruebas de ping y conexión y "Eliminar empleados".
 * Nada habla con un lector: los comandos solo quedan en la cola de la copia.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-tiempo-lector-config.mts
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
const { LectorRepositorio } =
  await import('../../libs/domain/src/control-tiempo/lector.repositorio.js');
const { LectorService } = await import('../../libs/domain/src/control-tiempo/lector.service.js');
const { LectorConfigService } =
  await import('../../libs/domain/src/control-tiempo/lector-config.service.js');
const { FotosLector } =
  await import('../../libs/domain/src/control-tiempo/lector-fotos.archivos.js');
const { RegistrosTiempoRepositorio } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.repositorio.js');
const { RegistrosTiempoService } =
  await import('../../libs/domain/src/control-tiempo/registros-tiempo.service.js');

const env = process.env;
const COPIA_PHP = 'mercaboy_prueba_lectorcfg_php';
const COPIA_ERP = 'mercaboy_prueba_lectorcfg_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `lectorcfg-${process.pid}.sql`);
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
const conScript = [...previos, 'sql/2026-12-10_tiempo-lector.sql'];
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
const DATOS_PHP = join(tmpdir(), `lectorcfg-php-${process.pid}`);
const DATOS_ERP = join(tmpdir(), `lectorcfg-erp-${process.pid}`);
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

const config = new LectorConfigService(new LectorRepositorio(dbErp), constantes, transacciones, {
  ahora: () => new Date(),
} as never);

const php = (p: Record<string, unknown>, copia = COPIA_PHP): Record<string, unknown> => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=UTC',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/tiempo-lector-config-copia.php',
    ],
    { env: { ...env, COPIA: copia, PETICION: JSON.stringify(p) }, maxBuffer: 16 * 1024 * 1024 },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const ultima = r.stdout.toString().trim().split('\n').pop() ?? 'null';
  return JSON.parse(ultima) as Record<string, unknown>;
};
const post = (datos: Record<string, unknown>, usuario = 1) =>
  php({ usuario, post: Object.fromEntries(Object.entries(datos).map(([k, v]) => [k, String(v)])) });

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
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  }
};

/** Resultado de erp-node con la forma del AJAX: { ok, ... } o { ok: false, error }. */
const erp = async (f: () => Promise<unknown>): Promise<Record<string, unknown>> => {
  try {
    return { ok: true, ...((await f()) as Record<string, unknown>) };
  } catch (e) {
    const r = (e as { getResponse?: () => { error?: string } }).getResponse?.();
    if (r?.error) return { ok: false, error: r.error };
    throw e;
  }
};
const soloError = (r: Record<string, unknown>) =>
  r.ok ? { ok: true } : { ok: false, error: r.error };

const CLAVE = 'INTEGROSTIME_HIKVISION_PASSWORD';
const constantesGuardadas = async (db: Pool) =>
  q(
    db,
    `SELECT name, value, type, visible, note, entity FROM llx_const
     WHERE name LIKE 'INTEGROSTIME_HIKVISION_%' AND name NOT IN ('${CLAVE}') ORDER BY name, entity`,
  );
const cola = async (db: Pool) =>
  (
    await q(
      db,
      `SELECT tipo, fk_user, employee_no, parametros, estado, fk_user_creat
       FROM llx_integrostime_dispositivo_comando ORDER BY rowid`,
    )
  ).map((c) => ({ ...c, parametros: JSON.parse(String(c.parametros)) }));
const mapeos = async (db: Pool) =>
  q(
    db,
    `SELECT fk_user, employee_no, sincronizado, es_admin, status FROM llx_integrostime_dispositivo_empleado ORDER BY fk_user`,
  );

// ── Punto de partida igual en las dos copias: sin configuración del lector ni cola.
for (const db of [dbPhp, dbErpAdmin]) {
  await q(db, `DELETE FROM llx_const WHERE name LIKE 'INTEGROSTIME_HIKVISION_%'`);
  await q(db, `DELETE FROM llx_integrostime_dispositivo_empleado`);
  await q(db, `DELETE FROM llx_integrostime_dispositivo_comando`);
  await q(db, `ALTER TABLE llx_integrostime_dispositivo_comando AUTO_INCREMENT = 1`);
}
const actor = { id: 1, login: 'admin', nombre: 'admin', admin: true, entity: 1 } as never;
const [noAdmin] = (
  await q(dbPhp, `SELECT rowid FROM llx_user WHERE admin = 0 AND statut = 1 ORDER BY rowid LIMIT 1`)
).map((f) => Number(f.rowid));
if (!noAdmin) throw new Error('Falta un usuario no administrador');
const actorNoAdmin = { id: noAdmin, login: 'x', nombre: 'x', admin: false, entity: 1 } as never;

console.log('Configuración inicial (sin constantes)');
const conexionPhp = (r: Record<string, unknown>) => {
  const d = r.data as Record<string, unknown>;
  return {
    host: d.host,
    puerto: Number(d.port),
    https: d.https,
    usuario: d.usuario,
    tieneClave: d.tiene_clave,
    fdidRostro: Number(d.fdid_rostro),
  };
};
const conexionErp = async () => {
  const { modoVerificacion: _m, ...c } = (await config.configuracion(actor)).conexion;
  return c;
};
comparar(
  'Conexión por defecto',
  conexionPhp(php({ get: { action: 'config' } })),
  await conexionErp(),
);

console.log('Guardar la conexión');
const conexion = {
  host: '192.168.1.50',
  port: 8080,
  https: 1,
  usuario: 'operador',
  password: 'Cl@ve#Prueba1',
  fdid_rostro: 2,
  verify_mode: 'face',
};
const aErp = (c: typeof conexion) => ({
  host: c.host,
  puerto: c.port,
  https: c.https === 1,
  usuario: c.usuario,
  clave: c.password,
  fdidRostro: c.fdid_rostro,
  modoVerificacion: c.verify_mode,
});
comparar(
  'Guardar conexión',
  soloError(post({ action: 'guardar', ...conexion })),
  soloError(await erp(() => config.guardarConexion(actor, aErp(conexion)))),
);
comparar(
  'Constantes de la conexión',
  await constantesGuardadas(dbPhp),
  await constantesGuardadas(dbErpAdmin),
);
const clavePhp = php({ leer: CLAVE }).valor;
const claveErpLeidaPorPhp = php({ leer: CLAVE }, COPIA_ERP).valor;
comparar('La clave guardada la lee igual el PHP (como el agente)', clavePhp, claveErpLeidaPorPhp);
comparar('La clave es la escrita', clavePhp === conexion.password, true);
const guardadaErp = (await q(dbErpAdmin, `SELECT value FROM llx_const WHERE name = '${CLAVE}'`))[0]
  ?.value;
comparar('La clave queda cifrada en la base', String(guardadaErp).startsWith('dolcrypt:'), true);
comparar(
  'Configuración después de guardar',
  conexionPhp(php({ get: { action: 'config' } })),
  await conexionErp(),
);

const sinClave = { ...conexion, password: '', host: '192.168.1.51' };
comparar(
  'Guardar sin clave conserva la clave',
  soloError(post({ action: 'guardar', ...sinClave })),
  soloError(await erp(() => config.guardarConexion(actor, aErp(sinClave)))),
);
comparar('Clave conservada', php({ leer: CLAVE }).valor, php({ leer: CLAVE }, COPIA_ERP).valor);
comparar(
  'Constantes tras guardar sin clave',
  await constantesGuardadas(dbPhp),
  await constantesGuardadas(dbErpAdmin),
);

const modoMalo = { ...sinClave, verify_mode: 'otro' };
comparar(
  'Rechaza un método de verificación inválido',
  soloError(post({ action: 'guardar', ...modoMalo })),
  soloError(await erp(() => config.guardarConexion(actor, aErp(modoMalo)))),
);
const hostMalo = { ...sinClave, host: 'http://192.168.1.5/isapi' };
comparar(
  'IP con http:// y ruta',
  soloError(post({ action: 'guardar', ...hostMalo })),
  soloError(await erp(() => config.guardarConexion(actor, aErp(hostMalo)))),
  'el ERP actual la guardaba y el agente fallaba al conectar; erp-node la rechaza',
);
// El PHP la dejó guardada: se repone para seguir comparando lo demás igual.
post({ action: 'guardar', ...sinClave });
const puertoCero = { ...sinClave, port: 0 };
comparar(
  'Puerto 0',
  soloError(post({ action: 'guardar', ...puertoCero })),
  soloError(await erp(() => config.guardarConexion(actor, aErp(puertoCero)))),
  'el ERP actual lo cambiaba en silencio por 80; erp-node pide un puerto válido',
);
post({ action: 'guardar', ...sinClave });

console.log('Equipo sin sensor de huella');
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `INSERT INTO llx_const (name, entity, value, type, visible, note) VALUES ('INTEGROSTIME_HIKVISION_SOPORTA_HUELLA', 1, '0', 'chaine', 0, '')`,
  );
}
const soloHuella = { ...sinClave, verify_mode: 'fpOrCard' };
comparar(
  'Rechaza un modo de solo huella',
  soloError(post({ action: 'guardar', ...soloHuella })),
  soloError(await erp(() => config.guardarConexion(actor, aErp(soloHuella)))),
);
const modosErp = (await config.configuracion(actor)).modos.map((m) => m.valor);
comparar(
  'Modos ofrecidos sin sensor (los de la página)',
  [
    'cardAndPw',
    'card',
    'faceOrFpOrCardOrPw',
    'faceAndPw',
    'faceAndCard',
    'face',
    'cardOrfaceOrPw',
    'cardOrFace',
    'cardOrFpOrPw',
  ],
  modosErp,
);

console.log('Reglas de marcación');
const reglas = {
  guardar_imagen: 0,
  minutos_intervalo: 7,
  registrar_horas_extra: 1,
  enviar_email_exito: 1,
  enviar_email_fallo: 0,
};
const reglasErp = (r: typeof reglas) => ({
  guardarImagen: r.guardar_imagen === 1,
  minutosIntervalo: r.minutos_intervalo,
  registrarHorasExtra: r.registrar_horas_extra === 1,
  emailExito: r.enviar_email_exito === 1,
  emailFallo: r.enviar_email_fallo === 1,
});
comparar(
  'Guardar reglas',
  soloError(post({ action: 'guardar_reglas', ...reglas })),
  soloError(await erp(() => config.guardarReglas(actor, reglasErp(reglas)))),
);
comparar(
  'Constantes de las reglas',
  await constantesGuardadas(dbPhp),
  await constantesGuardadas(dbErpAdmin),
);
comparar(
  'Minutos negativos',
  soloError(post({ action: 'guardar_reglas', ...reglas, minutos_intervalo: -5 })),
  soloError(
    await erp(() => config.guardarReglas(actor, reglasErp({ ...reglas, minutos_intervalo: -5 }))),
  ),
  'el ERP actual los cambiaba en silencio por 0; erp-node avisa',
);
post({ action: 'guardar_reglas', ...reglas });

console.log('Mensajes del lector');
const mensajes = {
  enabled: 1,
  authenticationSuccess: 'Autenticación OK',
  authenticationFailed: 'Rechazado',
  stranger: '',
};
const mensajesErp = (m: typeof mensajes) => ({
  activos: m.enabled === 1,
  exito: m.authenticationSuccess,
  fallo: m.authenticationFailed,
  desconocido: m.stranger,
});
const rPhp = post({ action: 'guardar_prompt', ...mensajes });
const rErp = await erp(() => config.guardarMensajes(actor, mensajesErp(mensajes)));
comparar(
  'Guardar mensajes (encola)',
  { ok: rPhp.ok, id: rPhp.rowid },
  { ok: rErp.ok, id: rErp.idComando },
);
comparar(
  'Constantes de los mensajes',
  await constantesGuardadas(dbPhp),
  await constantesGuardadas(dbErpAdmin),
);
const largo = { ...mensajes, authenticationSuccess: 'Bienvenidos a casa' };
comparar(
  'Mensaje de más de 16 caracteres',
  soloError(post({ action: 'guardar_prompt', ...largo })).ok,
  soloError(await erp(() => config.guardarMensajes(actor, mensajesErp(largo)))).ok,
);

console.log('Diagnóstico');
for (const tipo of ['test_ping', 'test_conexion']) {
  const a = post({ action: 'crear', tipo });
  const b = await erp(() => config.probar(actor, { tipo }));
  comparar(`Encola ${tipo}`, { ok: a.ok, id: a.rowid }, { ok: b.ok, id: b.idComando });
}
comparar(
  'Rechaza otro tipo de prueba',
  soloError(post({ action: 'crear', tipo: 'sync_usuario' })),
  soloError(await erp(() => config.probar(actor, { tipo: 'sync_usuario' }))),
);

console.log('No administrador');
comparar(
  'Leer la configuración',
  soloError(php({ usuario: noAdmin, get: { action: 'config' } })),
  soloError(await erp(() => config.configuracion(actorNoAdmin))),
);
comparar(
  'Guardar reglas',
  soloError(post({ action: 'guardar_reglas', ...reglas }, noAdmin)),
  soloError(await erp(() => config.guardarReglas(actorNoAdmin, reglasErp(reglas)))),
);

console.log('Eliminar empleados');
const libres = (
  await q(dbPhp, `SELECT rowid FROM llx_user WHERE statut = 1 AND rowid > 1 ORDER BY rowid LIMIT 4`)
).map((f) => Number(f.rowid));
const [A, B, C, D] = libres as [number, number, number, number];
for (const db of [dbPhp, dbErpAdmin]) {
  await q(
    db,
    `INSERT INTO llx_integrostime_dispositivo_empleado
       (fk_user, employee_no, pin, es_admin, sincronizado, status, date_creation, fk_user_creat)
     VALUES (${A}, '11', '', 0, 0, 1, NOW(), 1), (${B}, '12', '1234', 0, 1, 1, NOW(), 1),
            (${C}, '13', '', 1, 1, 1, NOW(), 1), (${D}, '14', '', 0, 1, 1, NOW(), 1)`,
  );
}
const noAdminPhp = php({ get: { action: 'listar_no_admin' } }).data as Array<{ fk_user: number }>;
comparar(
  'Cuántos se eliminarían',
  noAdminPhp.length,
  (await config.configuracion(actor)).empleadosNoAdmin,
);
for (const e of noAdminPhp) post({ action: 'eliminar_mapeo', fk_user: e.fk_user });
const r = await erp(() => servicio.desvincularTodos(actor));
comparar('Resultado', { ok: true }, { ok: r.ok });
comparar('Vínculos después de eliminar', await mapeos(dbPhp), await mapeos(dbErpAdmin));
comparar(
  'Eliminar empleados sin ser administrador',
  { ok: false, error: 'No autorizado' },
  soloError(await erp(() => servicio.desvincularTodos(actorNoAdmin))),
);

// El ERP actual encola los borrados por apellido; erp-node por id (orden de bloqueo): mismo conjunto.
const porTipoYUsuario = (x: Record<string, unknown>, y: Record<string, unknown>) =>
  String(x.tipo).localeCompare(String(y.tipo)) || Number(x.fk_user) - Number(y.fk_user);
const colaPhp = (await cola(dbPhp)).sort(porTipoYUsuario);
const colaErp = (await cola(dbErpAdmin)).sort(porTipoYUsuario);
comparar('Cola de comandos: cantidad', colaPhp.length, colaErp.length);
colaPhp.forEach((c, i) =>
  comparar(`Cola: #${i + 1} ${String(c.tipo)} (parámetros incluidos)`, c, colaErp[i]),
);
comparar(
  'Constantes al final',
  await constantesGuardadas(dbPhp),
  await constantesGuardadas(dbErpAdmin),
);

console.log(
  `\n${iguales + diferencias + esperadas} comparaciones: ${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`,
);
await Promise.all([dbPhp.end(), dbErpAdmin.end(), dbErpServicios.end()]);
limpiar();
process.exit(diferencias > 0 ? 1 : 0);
