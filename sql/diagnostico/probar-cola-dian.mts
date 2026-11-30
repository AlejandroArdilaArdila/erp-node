/**
 * Prueba de la cola de envío a la DIAN (ColaDianService) sobre una copia de mercaboy y un
 * FACTURADOR FALSO local (nunca el real). Comprueba:
 *  1. Dos instancias de la cola a la vez: cada documento se envía una sola vez.
 *  2. Un documento cuya factura tiene tomado el candado de la venta (tarea-factura:N) se salta.
 *  3. Los errores temporales (HTTP 500, código 98) quedan con espera; una vuelta inmediata no
 *     los reenvía; al vencer la espera se reintentan una vez más (intentos 2, espera 2 min).
 *  4. Los definitivos quedan terminados y no se reenvían.
 *  5. Con autenticación rechazada la cola se pausa sin contar intentos.
 *  6. Constancia de la corrida en la auditoría (módulo Mantenimiento).
 * erp-node corre con un usuario MySQL con solo los permisos de sql/2026-11-30_envio-dian.sql
 * y sql/2026-11-30_cola-dian.sql (más SELECT).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-cola-dian.mts
 *
 * Usa las credenciales de .env y deja la copia mercaboy_prueba_cola_dian para revisarla.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { randomBytes } = await import('node:crypto');
const http = await import('node:http');
const { readFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { EnvioDianRepositorio } =
  await import('../../libs/domain/src/facturacion/envio-dian.repositorio.js');
const { EnvioDianService } =
  await import('../../libs/domain/src/facturacion/envio-dian.service.js');
const { FacturadorDianCliente } =
  await import('../../libs/domain/src/facturacion/facturador-dian.cliente.js');
const { ColaDianRepositorio } =
  await import('../../libs/domain/src/facturacion/cola-dian.repositorio.js');
const { ColaDianService } = await import('../../libs/domain/src/facturacion/cola-dian.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_cola_dian';
const PUERTO = 39418;
const USUARIO = 'erp_cola_prueba';
const CLAVE = `Pr-${randomBytes(12).toString('base64url')}#9x`;
const SOCKET = '/var/lib/mysql/mysql.sock';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string, base?: string) =>
  execFileSync('mysql', [...mysqlArgs, ...(base ? [base] : []), '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copia, tabla y permisos
const volcado = join(tmpdir(), `cola-dian-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
mysql(
  `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);
const scriptCola = readFileSync('sql/2026-11-30_cola-dian.sql', 'utf8');
mysql(
  scriptCola.slice(
    scriptCola.indexOf('CREATE TABLE'),
    scriptCola.indexOf(';', scriptCola.indexOf('CREATE TABLE')) + 1,
  ),
  COPIA,
);
const permisos = ['sql/2026-11-30_envio-dian.sql', 'sql/2026-11-30_cola-dian.sql']
  .flatMap((f) => readFileSync(f, 'utf8').split('\n'))
  .filter((l) => l.startsWith('GRANT'))
  .map((l) =>
    l
      .replace('`mercaboy`', `\`${COPIA}\``)
      .replace("'erp_node'@'127.0.0.1'", `'${USUARIO}'@'localhost'`),
  )
  .join('\n');
mysql(
  `DROP USER IF EXISTS '${USUARIO}'@'localhost'; CREATE USER '${USUARIO}'@'localhost' IDENTIFIED BY '${CLAVE}';
   GRANT SELECT ON \`${COPIA}\`.* TO '${USUARIO}'@'localhost';
   ${permisos}`,
);
mysql(
  `DELETE FROM llx_const WHERE name IN ('FACTURACIONE_MYPARAM8','FACTURACIONE_API_USUARIO','FACTURACIONE_API_CLAVE','INTEGROS_DIAN_SIMULAR_ENVIO');
   INSERT INTO llx_const (name, entity, value, type, visible) VALUES
     ('FACTURACIONE_MYPARAM8', 1, 'http://127.0.0.1:${PUERTO}/api', 'chaine', 0),
     ('FACTURACIONE_API_USUARIO', 1, 'prueba', 'chaine', 0),
     ('FACTURACIONE_API_CLAVE', 1, 'clave-prueba', 'chaine', 0);`,
  COPIA,
);

// ---------------------------------------------------------------- facturador falso
let authOk = true;
const envios = new Map<string, number>();
const servidor = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c: Buffer) => (cuerpo += c.toString('utf8')));
  req.on('end', () => {
    if (req.url === '/api/login_check') {
      res.writeHead(authOk ? 200 : 401).end(JSON.stringify({ token: 'T' }));
      return;
    }
    let n = 'sin-numero';
    try {
      const v = (JSON.parse(cuerpo) as { dataFactura?: { number?: unknown } }).dataFactura?.number;
      if (v !== undefined && v !== null) n = String(v);
    } catch {
      /* no JSON */
    }
    envios.set(n, (envios.get(n) ?? 0) + 1);
    const d = Number(/(\d)$/.exec(n)?.[1] ?? 0);
    // Respuesta lenta: las dos instancias se solapan de verdad.
    setTimeout(() => {
      if (d % 3 === 1) res.writeHead(500).end('{}');
      else if (d % 3 === 2)
        res
          .writeHead(200)
          .end(JSON.stringify({ status: 0, statusCode: 98, message: 'en proceso' }));
      else
        res.writeHead(200).end(JSON.stringify({ status: 1, message: 'ok', fileNameAd: `ad${n}` }));
    }, 150);
  });
});
await new Promise<void>((ok) => servidor.listen(PUERTO, '127.0.0.1', ok));

// ---------------------------------------------------------------- dos instancias de erp-node
const reloj = new Reloj();
function instancia() {
  const pool = createPool({
    socketPath: SOCKET,
    user: USUARIO,
    password: CLAVE,
    database: COPIA,
    connectionLimit: 4,
    charset: 'utf8mb4',
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
  const consultas = new ConsultasPdoLegado(pool as never);
  const envio = new EnvioDianService(
    new EnvioDianRepositorio(consultas, new TransaccionesLegado(db, pool as never)),
    new FacturadorDianCliente(),
    new ConstantesService(new ConstantesRepositorio(db)),
    { dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '' } as never,
    reloj,
  );
  const cola = new ColaDianService(
    consultas,
    new ColaDianRepositorio(),
    envio,
    { dianEnvioCola: false, dianEnvioIntervaloSegundos: 60 } as never,
    reloj,
  );
  return { cola, pool };
}
const A = instancia();
const B = instancia();
const admin = createPool({
  socketPath: SOCKET,
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  connectionLimit: 2,
  dateStrings: true,
});
const q = async (sql: string, v: unknown[] = []) =>
  ((await admin.query(sql, v)) as unknown as [Array<Record<string, unknown>>])[0];

const fallas: string[] = [];
const comprobar = (ok: boolean, texto: string) => {
  console.log(`${ok ? '✔' : '✘'} ${texto}`);
  if (!ok) fallas.push(texto);
};
const TX = 'llx_facturacione_config_factura_transaccion_dian';
const pendientes = Number((await q(`SELECT COUNT(*) AS n FROM ${TX} WHERE estado < 0`))[0]?.n);

// 2. Una "venta" tiene tomado el candado de la factura del primer pendiente.
const [primero] = await q(
  `SELECT fk_factura, JSON_UNQUOTE(json_dian->'$.dataFactura.number') AS n FROM ${TX} WHERE estado < 0 ORDER BY date_creation, rowid LIMIT 1`,
);
const venta = await admin.getConnection();
await venta.query("SELECT GET_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256), 0)", [
  `tarea-factura:${String(primero?.fk_factura)}`,
]);

// 1. Dos instancias a la vez, varias vueltas (el lote es de 20 por vuelta).
let procesados = 0;
for (let i = 0; i < 6; i++) {
  const [ra, rb] = await Promise.all([A.cola.procesarPendientes(), B.cola.procesarPendientes()]);
  procesados += ra.procesados + rb.procesados;
  if (i === 0) {
    comprobar(
      [ra.motivo, rb.motivo].filter((m) => m === 'otra instancia').length === 1,
      'vuelta simultánea: una instancia procesa y la otra cede ("otra instancia")',
    );
  }
}
const repetidos = [...envios].filter(([, c]) => c > 1);
comprobar(repetidos.length === 0, `ningún documento enviado dos veces (${envios.size} distintos)`);
comprobar(
  !envios.has(String(primero?.n)),
  `el documento con la venta en curso (factura ${String(primero?.fk_factura)}) se saltó`,
);
comprobar(
  procesados === pendientes - 1,
  `procesados ${procesados} de ${pendientes} pendientes (menos el de la venta)`,
);
await venta.query("SELECT RELEASE_LOCK(SHA2(CONCAT(DATABASE(), ':', ?), 256))", [
  `tarea-factura:${String(primero?.fk_factura)}`,
]);
venta.release();

// 3 y 4. Estado del control.
const control = await q(
  'SELECT estado, ultimo_resultado AS r, intentos, TIMESTAMPDIFF(SECOND, NOW(), proximo_intento) AS s FROM llx_erp_envio_dian',
);
const temporales = control.filter((c) => Number(c.estado) === 0);
const terminados = control.filter((c) => Number(c.estado) === 1);
comprobar(
  terminados.every((c) => c.r === 'Aceptado'),
  `terminados ${terminados.length}: todos aceptados`,
);
comprobar(
  temporales.length > 0 &&
    temporales.every((c) => Number(c.intentos) === 1 && Number(c.s) > 30 && Number(c.s) <= 60),
  `temporales ${temporales.length}: intentos 1, próximo en ~1 min`,
);
const antes = [...envios.values()].reduce((a, b) => a + b, 0);
await A.cola.procesarPendientes();
comprobar(
  [...envios.values()].reduce((a, b) => a + b, 0) === antes + 1,
  'vuelta inmediata: solo se envía el documento que tenía la venta (los demás esperan su turno)',
);
const temporalesAhora = Number(
  (await q('SELECT COUNT(*) AS n FROM llx_erp_envio_dian WHERE estado = 0'))[0]?.n,
);
await q('UPDATE llx_erp_envio_dian SET proximo_intento = NOW() WHERE estado = 0');
envios.clear();
let reintentados = 0;
for (let i = 0; i < 3; i++) reintentados += (await A.cola.procesarPendientes()).procesados;
const control2 = await q(
  `SELECT c.intentos, TIMESTAMPDIFF(SECOND, NOW(), c.proximo_intento) AS s FROM llx_erp_envio_dian c
     JOIN ${TX} t ON t.rowid = c.fk_transaccion AND c.tabla = '${TX}'
    WHERE c.estado = 0 AND t.fk_factura <> ?`,
  [primero?.fk_factura],
);
comprobar(
  reintentados === temporalesAhora && [...envios.values()].every((c) => c === 1),
  `al vencer la espera se reintentan una vez (${reintentados})`,
);
comprobar(
  control2.every((c) => Number(c.intentos) === 2 && Number(c.s) > 90 && Number(c.s) <= 120),
  'segundo intento: espera de 2 min',
);
const aceptadosTx = Number((await q(`SELECT COUNT(*) AS n FROM ${TX} WHERE estado = '1'`))[0]?.n);
const terminadosCtl = Number(
  (await q('SELECT COUNT(*) AS n FROM llx_erp_envio_dian WHERE estado = 1'))[0]?.n,
);
comprobar(
  aceptadosTx === terminadosCtl,
  `aceptadas en Dolibarr (${aceptadosTx}) = terminadas en la cola (${terminadosCtl})`,
);

// 5. Autenticación rechazada: pausa sin contar intentos.
await q('UPDATE llx_erp_envio_dian SET proximo_intento = NOW() WHERE estado = 0');
authOk = false;
envios.clear();
const C = instancia();
const rc = await C.cola.procesarPendientes();
const rc2 = await C.cola.procesarPendientes();
const control3 = await q('SELECT MAX(intentos) AS m FROM llx_erp_envio_dian WHERE estado = 0');
comprobar(
  envios.size === 0 && rc2.motivo === 'pausa' && Number(control3[0]?.m) === 2,
  `auth rechazada: "${rc.motivo ?? ''}", luego en pausa, sin envíos ni intentos contados`,
);

// 6. Constancias de la corrida.
const constancias = await q(
  "SELECT COUNT(*) AS n FROM llx_integros_auditoria_cambios WHERE modulo = 'mantenimiento' AND card = '/erp-node/cola-dian'",
);
comprobar(Number(constancias[0]?.n) > 0, `constancias de la corrida: ${String(constancias[0]?.n)}`);

servidor.close();
for (const p of [A.pool, B.pool, C.pool, admin]) await p.end();
mysql(`DROP USER IF EXISTS '${USUARIO}'@'localhost'`);
console.log(fallas.length === 0 ? 'PRUEBA APROBADA' : `FALLAS: ${fallas.length}`);
process.exit(fallas.length === 0 ? 0 : 1);
