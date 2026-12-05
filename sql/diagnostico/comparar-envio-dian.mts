/**
 * Compara el envío a la DIAN de Dolibarr (scripts/dian/enviarFacturasDian.php, el real, vía
 * sql/diagnostico/php/enviar-dian-copia.php) con el de erp-node (EnvioDianService), cada uno
 * sobre su propia copia de mercaboy y contra el mismo FACTURADOR FALSO local: nunca se llama
 * al facturador ni a la DIAN reales.
 *
 * El facturador falso responde según el número del documento (dataFactura.number): aceptado,
 * rechazado, regla 90 "procesado anteriormente", código 98, HTTP 500, 401 (token vencido, una
 * vez) y 200 que no es JSON. Antes de enviar, en las dos copias: logs previos (un envío con
 * XmlDocumentKey para la regla 90 y errores anteriores que el aceptado debe borrar).
 *
 * Después compara las transacciones DIAN, llx_facturacione_log_dian y las constancias de la
 * auditoría. Diferencias esperadas (correcciones de erp-node): el 200 que no es JSON y el
 * texto del origen en la constancia ("Lote automático (erp-node)", se normaliza).
 *
 * erp-node corre con el usuario erp_node y SOLO los permisos de sql/2026-11-30_envio-dian.sql
 * (más SELECT), para comprobar que alcanzan.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-envio-dian.mts
 *
 * Usa las credenciales de .env (las que pueden crear bases) y deja las copias
 * mercaboy_prueba_envio_php y mercaboy_prueba_envio_erp para revisarlas.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { createHash } = await import('node:crypto');
const http = await import('node:http');
const { readFileSync, writeFileSync, rmSync } = await import('node:fs');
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
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const ORIGEN = 'mercaboy';
const COPIA_PHP = 'mercaboy_prueba_envio_php';
const COPIA_ERP = 'mercaboy_prueba_envio_erp';
const PUERTO = 39417;
const CLAVE_ERP = `Pr-${(await import('node:crypto')).randomBytes(12).toString('base64url')}#9x`;
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string, base?: string) =>
  execFileSync('mysql', [...mysqlArgs, ...(base ? [base] : []), '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copias
const volcado = join(tmpdir(), `envio-dian-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
for (const c of [COPIA_PHP, COPIA_ERP]) {
  mysql(
    `DROP DATABASE IF EXISTS ${c}; CREATE DATABASE ${c} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${c} < ${volcado}`], { env: mysqlEnv });
}
rmSync(volcado);

// Usuario de prueba para erp-node con los permisos del script (y SELECT), solo en la copia.
const permisos = readFileSync('sql/2026-11-30_envio-dian.sql', 'utf8')
  .split('\n')
  .filter((l) => l.startsWith('GRANT'))
  .map((l) =>
    l
      .replace('`mercaboy`', `\`${COPIA_ERP}\``)
      .replace("'erp_node'@'127.0.0.1'", "'erp_envio_prueba'@'localhost'"),
  )
  .join('\n');
mysql(
  `DROP USER IF EXISTS 'erp_envio_prueba'@'localhost'; CREATE USER 'erp_envio_prueba'@'localhost' IDENTIFIED BY '${CLAVE_ERP}';
   GRANT SELECT ON \`${COPIA_ERP}\`.* TO 'erp_envio_prueba'@'localhost';
   ${permisos}`,
);

// ---------------------------------------------------------------- facturador falso
type Escenario = 'aceptado' | 'rechazado' | 'regla90' | 'c98' | 'http500' | 'token401' | 'nojson';
const ESCENARIOS: Escenario[] = [
  'aceptado',
  'rechazado',
  'regla90',
  'c98',
  'http500',
  'token401',
  'nojson',
];
const clave = (n: string, sal = '') =>
  createHash('sha384')
    .update(sal + n)
    .digest('hex')
    .toUpperCase();

const base = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA_PHP,
  connectionLimit: 2,
  charset: 'utf8mb4',
  dateStrings: true,
});
type Fila = Record<string, unknown>;
const consultar = async (copia: string, sql: string, v: unknown[] = []) =>
  ((await base.query(sql.replaceAll('{db}', copia), v)) as unknown as [Fila[]])[0];

const numeros = (
  await consultar(
    COPIA_PHP,
    `SELECT DISTINCT JSON_UNQUOTE(json_dian->'$.dataFactura.number') AS n FROM {db}.llx_facturacione_config_factura_transaccion_dian WHERE estado < 0
     UNION SELECT DISTINCT JSON_UNQUOTE(json_dian->'$.dataFactura.number') FROM {db}.llx_facturacione_config_factura_pos_transaccion_dian WHERE estado < 0`,
  )
)
  .map((f) => (f.n === null ? 'sin-numero' : String(f.n)))
  .sort();
const escenario = (n: string): Escenario =>
  n === 'sin-numero'
    ? 'aceptado'
    : (ESCENARIOS[numeros.indexOf(n) % ESCENARIOS.length] ?? 'aceptado');

function respuesta(n: string, esc: Escenario): [number, string] {
  const aceptado = {
    status: 1,
    message: 'Documento procesado',
    responseDian: '<ok/>',
    responseDianLog: `<s:Envelope><b:IsValid>true</b:IsValid><b:XmlDocumentKey>${clave(n)}</b:XmlDocumentKey></s:Envelope>`,
    statusCode: '00',
    statusDescription: 'Procesado Correctamente.',
    fileNameXml: `fv${n}.xml`,
    fileNameAd: `ad${n}.xml`,
    invoiceDian: `<Invoice>${n}</Invoice>`,
  };
  switch (esc) {
    case 'aceptado':
    case 'token401':
      return [200, JSON.stringify(aceptado)];
    case 'rechazado':
      return [
        200,
        JSON.stringify({
          status: 0,
          message: 'Documento con errores en campos mandatorios.',
          responseDian: '<c:string>Regla: FAU04, Rechazo: No fue informado el valor.</c:string>',
          responseDianLog: `<x><c:string>Regla: FAU04, Rechazo: ${n}</c:string><b:XmlDocumentKey>${clave(n)}</b:XmlDocumentKey></x>`,
          statusCode: '99',
          statusDescription: 'Validación contiene errores en campos mandatorios.',
          fileNameXml: `fv${n}.xml`,
          invoiceDian: `<Invoice>${n}</Invoice>`,
        }),
      ];
    case 'regla90':
      return [
        200,
        JSON.stringify({
          status: 0,
          message: 'Documento con errores en campos mandatorios.',
          responseDian: 'Regla: 90, Rechazo: Documento procesado anteriormente.',
          responseDianLog: `<x>Regla: 90, Rechazo: Documento procesado anteriormente. <b:XmlDocumentKey>${clave(n, 'r90')}</b:XmlDocumentKey></x>`,
          statusCode: '99',
          statusDescription: 'Validación contiene errores en campos mandatorios.',
          fileNameXml: `fv${n}.xml`,
          invoiceDian: `<Invoice>${n}</Invoice>`,
        }),
      ];
    case 'c98':
      return [
        200,
        JSON.stringify({
          status: 0,
          message: 'Documento en proceso',
          responseDian: '<b:StatusCode>98</b:StatusCode>',
          statusCode: 98,
          statusDescription: 'En proceso de validación',
          fileNameXml: `fv${n}.xml`,
          invoiceDian: `<Invoice>${n}</Invoice>`,
        }),
      ];
    case 'http500':
      return [500, '{"error":"interno"}'];
    case 'nojson':
      return [200, '<html><body>Bad gateway</body></html>'];
  }
}

let logins = 0;
let vistos401 = 0;
const peticiones: string[] = [];
const servidor = http.createServer((req, res) => {
  let cuerpo = '';
  req.on('data', (c: Buffer) => (cuerpo += c.toString('utf8')));
  req.on('end', () => {
    const ruta = req.url ?? '';
    if (ruta === '/api/login_check') {
      const d = JSON.parse(cuerpo || '{}') as { username?: string; password?: string };
      if (d.username !== 'prueba' || d.password !== 'clave-prueba') {
        res.writeHead(401).end('{}');
        return;
      }
      logins++;
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ token: `T${logins}` }));
      return;
    }
    let n = 'sin-numero';
    try {
      const v = (JSON.parse(cuerpo) as { dataFactura?: { number?: unknown } }).dataFactura?.number;
      if (v !== undefined && v !== null) n = String(v);
    } catch {
      /* cuerpo no JSON */
    }
    peticiones.push(`${ruta} ${n}`);
    const esc = escenario(n);
    if (esc === 'token401' && req.headers.authorization === 'Bearer T1' && vistos401 === 0) {
      vistos401++;
      res.writeHead(401).end('{}');
      return;
    }
    const [status, texto] = respuesta(n, esc);
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(texto);
  });
});
await new Promise<void>((ok) => servidor.listen(PUERTO, '127.0.0.1', ok));
const reiniciarFacturador = () => {
  logins = 0;
  vistos401 = 0;
  peticiones.length = 0;
};

// ---------------------------------------------------------------- preparación (igual en las dos)
for (const c of [COPIA_PHP, COPIA_ERP]) {
  await consultar(
    c,
    `DELETE FROM {db}.llx_const WHERE name IN ('FACTURACIONE_MYPARAM8','FACTURACIONE_API_USUARIO','FACTURACIONE_API_CLAVE','INTEGROS_DIAN_SIMULAR_ENVIO')`,
  );
  await consultar(
    c,
    `INSERT INTO {db}.llx_const (name, entity, value, type, visible) VALUES
       ('FACTURACIONE_MYPARAM8', 1, 'http://127.0.0.1:${PUERTO}/api', 'chaine', 0),
       ('FACTURACIONE_API_USUARIO', 1, 'prueba', 'chaine', 0),
       ('FACTURACIONE_API_CLAVE', 1, 'clave-prueba', 'chaine', 0)`,
  );
  const docs = await consultar(
    c,
    `SELECT fk_factura, JSON_UNQUOTE(json_dian->'$.dataFactura.number') AS n,
            IF(type_code = 'nc', 2, IF(type_code = 'ds', 3, IF(type_code = 'ncs', 4, 1))) AS tipo
       FROM {db}.llx_facturacione_config_factura_transaccion_dian WHERE estado < 0`,
  );
  let i = 0;
  for (const d of docs) {
    const n = d.n === null ? 'sin-numero' : String(d.n);
    const esc = escenario(n);
    if (esc === 'regla90' && i++ % 2 === 0) {
      // Envío previo que la DIAN sí aceptó (su respuesta se perdió).
      await consultar(
        c,
        'INSERT INTO {db}.llx_facturacione_log_dian (fk_facture, tipo_factura, log_txt, estado) VALUES (?, ?, ?, 0), (?, ?, ?, 0)',
        [
          d.fk_factura,
          d.tipo,
          `<x><b:XmlDocumentKey>${clave(n, 'prev')}</b:XmlDocumentKey></x>`,
          d.fk_factura,
          d.tipo,
          'error de conexión',
        ],
      );
    }
    if (esc === 'aceptado') {
      await consultar(
        c,
        'INSERT INTO {db}.llx_facturacione_log_dian (fk_facture, tipo_factura, log_txt, estado) VALUES (?, ?, ?, 0), (?, ?, ?, 0)',
        [
          d.fk_factura,
          d.tipo,
          'error previo que debe borrarse',
          d.fk_factura,
          d.tipo,
          'Documento procesado anteriormente (se conserva)',
        ],
      );
    }
  }
}

// ---------------------------------------------------------------- Dolibarr (PHP real)
reiniciarFacturador();
// Asíncrono: con execFileSync el facturador falso (este mismo proceso) no podría responder.
const { execFile } = await import('node:child_process');
const salidaPhp = await new Promise<string>((ok, mal) =>
  execFile(
    'php83',
    ['sql/diagnostico/php/enviar-dian-copia.php'],
    { env: { ...env, COPIA: COPIA_PHP }, maxBuffer: 256 * 1024 * 1024, timeout: 600_000 },
    (error, stdout) => (error ? mal(error) : ok(stdout)),
  ),
);
const peticionesPhp = [...peticiones];
console.log(
  `PHP: ${peticionesPhp.length} envíos, ${logins} logins, ${salidaPhp.length} bytes de salida`,
);

// ---------------------------------------------------------------- erp-node
reiniciarFacturador();
const poolErp = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: 'erp_envio_prueba',
  password: CLAVE_ERP,
  database: COPIA_ERP,
  connectionLimit: 3,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const db = drizzle({ client: poolErp, schema: esquema, mode: 'default' }) as never;
const servicio = new EnvioDianService(
  new EnvioDianRepositorio(
    new ConsultasPdoLegado(poolErp as never),
    new TransaccionesLegado(db, poolErp as never),
  ),
  new FacturadorDianCliente(),
  new ConstantesService(new ConstantesRepositorio(db)),
  { dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '' } as never,
  new Reloj(),
);
const resumen = await servicio.enviarPendientes();
const peticionesErp = [...peticiones];
console.log(
  `erp-node: ${peticionesErp.length} envíos, ${logins} logins; enviados ${resumen.enviados.length}, con errores ${resumen.conErrores.length}, fatal ${resumen.errorFatal ?? '-'}`,
);
servidor.close();

// ---------------------------------------------------------------- comparación
const porNumero = new Map<string, Escenario>();
for (const n of numeros) porNumero.set(n, escenario(n));
const ESPERADAS = new Set<Escenario>(['nojson']);
const diferencias: string[] = [];
const esperadas: string[] = [];

const tablas = [
  ['llx_facturacione_config_factura_transaccion_dian', 'request_factura_dian'],
  ['llx_facturacione_config_factura_pos_transaccion_dian', 'request_factura_dian'],
  ['llx_facturacione_config_cuenta_cobro_transaccion_dian', 'request_cc_dian'],
] as const;
let filasTx = 0;
for (const [t, req] of tablas) {
  const sql = `SELECT rowid, id_dian, JSON_UNQUOTE(json_dian->'$.dataFactura.number') AS n, estado, response_dian, estado_descripcion,
                      estado_mensaje, file_name, ${req} AS req, ad_file_name, cufe, cude, CAST(json_dian AS CHAR) AS json
                 FROM {db}.${t} ORDER BY rowid`;
  const a = await consultar(COPIA_PHP, sql);
  const b = await consultar(COPIA_ERP, sql);
  filasTx += a.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const fa = a[i] ?? {};
    const fb = b[i] ?? {};
    const n = fa.n === null || fa.n === undefined ? 'sin-numero' : String(fa.n);
    for (const k of Object.keys({ ...fa, ...fb })) {
      if (String(fa[k]) !== String(fb[k])) {
        const linea = `${t}#${String(fa.rowid)} (${String(fa.id_dian)}, ${porNumero.get(n) ?? '?'}) ${k}: PHP=${JSON.stringify(fa[k])?.slice(0, 80)} erp=${JSON.stringify(fb[k])?.slice(0, 80)}`;
        (ESPERADAS.has(porNumero.get(n) as Escenario) ? esperadas : diferencias).push(linea);
      }
    }
  }
}

const logsSql = `SELECT l.fk_facture, l.tipo_factura, l.log_txt, l.estado,
                        (SELECT JSON_UNQUOTE(t.json_dian->'$.dataFactura.number') FROM {db}.llx_facturacione_config_factura_transaccion_dian t WHERE t.fk_factura = l.fk_facture LIMIT 1) AS n
                   FROM {db}.llx_facturacione_log_dian l ORDER BY l.fk_facture, l.tipo_factura, l.estado, l.log_txt`;
const clavesLog = (filas: Fila[]) =>
  filas.map(
    (f) =>
      `${String(f.n)}|${String(f.fk_facture)}|${String(f.tipo_factura)}|${String(f.estado)}|${String(f.log_txt)}`,
  );
const logsA = clavesLog(await consultar(COPIA_PHP, logsSql));
const logsB = clavesLog(await consultar(COPIA_ERP, logsSql));
const resta = (x: string[], y: string[]) => {
  const m = new Map<string, number>();
  for (const v of y) m.set(v, (m.get(v) ?? 0) + 1);
  return x.filter((v) => {
    const c = m.get(v) ?? 0;
    if (c > 0) {
      m.set(v, c - 1);
      return false;
    }
    return true;
  });
};
for (const [lado, filas] of [
  ['solo PHP', resta(logsA, logsB)],
  ['solo erp', resta(logsB, logsA)],
] as const) {
  for (const f of filas) {
    const linea = `log ${lado}: ${f.slice(0, 160)}`;
    (ESPERADAS.has(porNumero.get(f.split('|')[0] ?? '') as Escenario)
      ? esperadas
      : diferencias
    ).push(linea);
  }
}

const audSql = `SELECT elementtype, fk_element, modulo, card, fk_user, cambios FROM {db}.llx_integros_auditoria_cambios
                 WHERE modulo IN ('dian_facturas', 'facturas_proveedor') AND cambios LIKE '%envio_dian%'
                   AND rowid > (SELECT IFNULL(MAX(rowid), 0) FROM ${ORIGEN}.llx_integros_auditoria_cambios)`;
const constancias = (filas: Fila[]) =>
  filas
    .flatMap((f) =>
      (JSON.parse(String(f.cambios)) as Array<{ campo: string; despues: string }>)
        .filter((c) => c.campo === 'envio_dian')
        .map(
          (c) =>
            `${String(f.elementtype)}|${String(f.fk_element)}|${String(f.modulo)}|${String(f.card)}|${String(f.fk_user)}|${c.despues.replace(' · Lote automático (erp-node)', ' · Lote automático')}`,
        ),
    )
    .sort();
const audA = constancias(await consultar(COPIA_PHP, audSql));
const audB = constancias(await consultar(COPIA_ERP, audSql));
const noJsonFacturas = new Set(
  (
    await consultar(
      COPIA_PHP,
      `SELECT fk_factura, JSON_UNQUOTE(json_dian->'$.dataFactura.number') AS n FROM {db}.llx_facturacione_config_factura_transaccion_dian`,
    )
  )
    .filter((f) => porNumero.get(String(f.n)) === 'nojson')
    .map((f) => String(f.fk_factura)),
);
for (const [lado, filas] of [
  ['solo PHP', resta(audA, audB)],
  ['solo erp', resta(audB, audA)],
] as const) {
  for (const f of filas) {
    const linea = `constancia ${lado}: ${f.slice(0, 200)}`;
    (noJsonFacturas.has(f.split('|')[1] ?? '') ? esperadas : diferencias).push(linea);
  }
}

const peticionesIguales =
  JSON.stringify([...peticionesPhp].sort()) === JSON.stringify([...peticionesErp].sort());
const cuenta = (e: Escenario) => numeros.filter((n) => porNumero.get(n) === e).length;
const informe = [
  `Documentos pendientes: ${numeros.length} (${ESCENARIOS.map((e) => `${e} ${cuenta(e)}`).join(', ')})`,
  `Transacciones comparadas: ${filasTx}; logs PHP ${logsA.length} / erp ${logsB.length}; constancias PHP ${audA.length} / erp ${audB.length}`,
  `Peticiones al facturador iguales (endpoint y documento): ${peticionesIguales ? 'sí' : 'NO'}`,
  `Diferencias NO esperadas: ${diferencias.length}`,
  ...diferencias.slice(0, 60).map((d) => `  ${d}`),
  `Diferencias esperadas (200 que no es JSON, corrección de erp-node): ${esperadas.length}`,
  ...esperadas.slice(0, 20).map((d) => `  ${d}`),
].join('\n');
console.log(informe);
writeFileSync(join(tmpdir(), 'comparar-envio-dian.txt'), informe);
await poolErp.end();
await base.end();
mysql("DROP USER IF EXISTS 'erp_envio_prueba'@'localhost'");
process.exit(diferencias.length === 0 && peticionesIguales ? 0 : 1);
