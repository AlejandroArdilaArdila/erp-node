/**
 * Compara las entradas/salidas de caja en TypeScript (crearEntradaSalida, etapa 14) con
 * sp_pos_entrada_salida_crear (y su documento contable de corresponsal): cada uno en su copia
 * (COPIA_SP / COPIA_TS, idénticas), con la misma hora de sesión. Arma en las dos copias el mismo
 * escenario (productos de consignación/retiro y plantillas tipo_doc 12/13), corre la misma lista
 * de movimientos y compara las respuestas y las tablas que tocan. ESCRIBE: solo copias.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_esp COPIA_TS=mercaboy_prueba_ets \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-entradas-salidas.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { crearEntradaSalida } = await import('../../libs/domain/src/pos/entradas-salidas-nativa.js');

type Fila = Record<string, unknown>;
const env = process.env;
const [copiaSp, copiaTs] = [env.COPIA_SP ?? '', env.COPIA_TS ?? ''];
if (!copiaSp.includes('prueba') || !copiaTs.includes('prueba') || copiaSp === copiaTs) {
  throw new Error('COPIA_SP y COPIA_TS deben ser dos copias distintas (con "prueba").');
}
const pool = (database: string, usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
  createPool({
    host: env.LEGACY_DB_HOST,
    port: Number(env.LEGACY_DB_PORT ?? 3306),
    user: usuario,
    password: clave,
    database,
    connectionLimit: 2,
    charset: 'utf8mb4',
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
const poolSp = pool(copiaSp);
const poolTs = pool(copiaTs);
// Con USUARIO_TS/CLAVE_TS el lado TS corre con un usuario de permisos mínimos.
const poolNativa = env.USUARIO_TS ? pool(copiaTs, env.USUARIO_TS, env.CLAVE_TS) : poolTs;
const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
  ((await p.query(sql, v)) as unknown as [Fila[]])[0];

// ---- Escenario (igual en las dos copias) ----
const [p1, p2, p3, p4, p5, p6, p7, p8, p9] = [5031, 5032, 5033, 5034, 5035, 5036, 5037, 5038, 5039];
const preparar = [
  `UPDATE llx_product_extrafields SET consignacion = 0, retiro = 0`,
  `UPDATE llx_product_extrafields SET consignacion = 1, fk_plantilla_contable = '901' WHERE fk_object = ${p1}`,
  `UPDATE llx_product_extrafields SET retiro = 1, fk_plantilla_contable = '901' WHERE fk_object = ${p2}`,
  `UPDATE llx_product_extrafields SET consignacion = 1, retiro = 1, fk_plantilla_contable = '901' WHERE fk_object = ${p3}`,
  `UPDATE llx_product_extrafields SET consignacion = 1, fk_plantilla_contable = NULL WHERE fk_object = ${p4}`,
  `UPDATE llx_product_extrafields SET retiro = 1, fk_plantilla_contable = '999' WHERE fk_object = ${p5}`,
  `UPDATE llx_product_extrafields SET consignacion = 1, fk_plantilla_contable = '9a' WHERE fk_object = ${p6}`,
  `UPDATE llx_product_extrafields SET consignacion = 1, fk_plantilla_contable = '902' WHERE fk_object = ${p7}`,
  `UPDATE llx_product_extrafields SET retiro = 1, fk_plantilla_contable = '903' WHERE fk_object = ${p8}`,
  `UPDATE llx_product_extrafields SET consignacion = 2, fk_plantilla_contable = '901' WHERE fk_object = ${p9}`,
  `DELETE FROM llx_integros_plantillas_contables_cuentas WHERE fk_plantilla IN (901, 902, 903)`,
  `INSERT INTO llx_integros_plantillas_contables_cuentas (fk_plantilla, tipo_doc, tipo_contribuyente, cuenta, naturaleza) VALUES
     (901, 13, 2, 1105, 'D'), (901, 13, 2, 11, 'C'), (901, 13, 1, 1, 'D'),
     (901, 12, 2, 11, 'D'), (901, 12, 2, 77777777, 'C'),
     (902, 13, 2, 1105, 'D'),
     (903, 12, 2, 1105, 'd '), (903, 12, 2, 11, 'c'), (903, 12, 2, 1, 'X')`,
];
for (const p of [poolSp, poolTs]) for (const sql of preparar) await q(p, sql);

const largo = (n: number) => 'x'.repeat(n);
const casos: Array<[string, string]> = [
  [
    'entrada con caja',
    '{"monto":15000,"tipo":1,"fk_usuario":1,"fk_client":0,"descripcion":"Base","facturas_afectadas":[],"refLocal":"R-1","fk_caja_local":"1-28112026062920-0002","fk_product":0,"metodos_pago":null}',
  ],
  [
    'repetida por refLocal',
    '{"monto":15000,"tipo":1,"fk_usuario":1,"refLocal":"R-1","fk_product":0}',
  ],
  [
    'salida sin caja (apertura activa del usuario)',
    '{"monto":2000,"tipo":2,"fk_usuario":3,"descripcion":"Pago","refLocal":"R-2"}',
  ],
  [
    'sin caja ni apertura',
    '{"monto":2000,"tipo":2,"fk_usuario":77,"refLocal":"R-3","fk_caja_local":""}',
  ],
  [
    'caja desconocida',
    '{"monto":2000,"tipo":2,"fk_usuario":1,"refLocal":"R-4","fk_caja_local":"NO-EXISTE"}',
  ],
  [
    'consignación → RC',
    `{"monto":50000,"tipo":1,"fk_usuario":1,"fk_client":2,"descripcion":"Consig","refLocal":"R-5","fk_product":${p1},"metodos_pago":[{"idMetodo":1,"valor":50000}]}`,
  ],
  [
    'otra consignación → RC siguiente',
    `{"monto":7000,"tipo":1,"fk_usuario":1,"fk_client":3,"refLocal":"R-6","fk_product":${p1}}`,
  ],
  [
    'retiro → CE (cuenta sin nombre)',
    `{"monto":30000,"tipo":2,"fk_usuario":1,"fk_client":2,"refLocal":"R-7","fk_product":${p2}}`,
  ],
  [
    'consignación y retiro',
    `{"monto":100,"tipo":1,"fk_usuario":1,"fk_client":2,"refLocal":"R-8","fk_product":${p3}}`,
  ],
  [
    'sin plantilla',
    `{"monto":100,"tipo":1,"fk_usuario":1,"fk_client":2,"refLocal":"R-9","fk_product":${p4}}`,
  ],
  [
    'plantilla sin líneas',
    `{"monto":100,"tipo":2,"fk_usuario":1,"fk_client":2,"refLocal":"R-10","fk_product":${p5}}`,
  ],
  [
    'plantilla no numérica (advertencia)',
    `{"monto":100,"tipo":1,"fk_usuario":1,"fk_client":2,"refLocal":"R-11","fk_product":${p6}}`,
  ],
  [
    'sin partida doble',
    `{"monto":100,"tipo":1,"fk_usuario":1,"fk_client":2,"refLocal":"R-12","fk_product":${p7}}`,
  ],
  [
    'naturaleza con espacios y minúsculas',
    `{"monto":4500,"tipo":2,"fk_usuario":1,"fk_client":2,"refLocal":"R-13","fk_product":${p8}}`,
  ],
  [
    'consignacion = 2 (retiro)',
    `{"monto":100,"tipo":1,"fk_usuario":1,"fk_client":2,"refLocal":"R-14","fk_product":${p9}}`,
  ],
  [
    'corresponsal sin cliente',
    `{"monto":100,"tipo":1,"fk_usuario":1,"fk_client":0,"refLocal":"R-15","fk_product":${p1}}`,
  ],
  ['producto normal', '{"monto":100,"tipo":1,"fk_usuario":1,"refLocal":"R-16","fk_product":11}'],
  ['monto 0', '{"monto":0,"tipo":1,"fk_usuario":1,"refLocal":"R-17"}'],
  ['monto negativo', '{"monto":-5,"tipo":1,"fk_usuario":1,"refLocal":"R-18"}'],
  ['monto decimal 10.5', '{"monto":10.5,"tipo":1,"fk_usuario":1,"refLocal":"R-19"}'],
  ['monto decimal 10.4', '{"monto":10.4,"tipo":1,"fk_usuario":1,"refLocal":"R-20"}'],
  ['monto texto', '{"monto":"abc","tipo":1,"fk_usuario":1,"refLocal":"R-21"}'],
  ['monto texto numérico', '{"monto":"250","tipo":1,"fk_usuario":1,"refLocal":"R-22"}'],
  ['monto fuera de rango', '{"monto":3000000000,"tipo":1,"fk_usuario":1,"refLocal":"R-23"}'],
  ['tipo 3', '{"monto":10,"tipo":3,"fk_usuario":1,"refLocal":"R-24"}'],
  ['sin tipo', '{"monto":10,"fk_usuario":1,"refLocal":"R-25"}'],
  ['tipo 300', '{"monto":10,"tipo":300,"fk_usuario":1,"refLocal":"R-26"}'],
  ['sin usuario', '{"monto":10,"tipo":1,"refLocal":"R-27"}'],
  [
    'descripción de 300',
    `{"monto":10,"tipo":1,"fk_usuario":1,"descripcion":"${largo(300)}","refLocal":"R-28"}`,
  ],
  ['refLocal de 300', `{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":"${largo(300)}"}`],
  [
    'caja de 40',
    `{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":"R-29","fk_caja_local":"${largo(40)}"}`,
  ],
  ['refLocal null', '{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":null}'],
  ['refLocal null otra vez', '{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":null}'],
  ['sin refLocal', '{"monto":10,"tipo":1,"fk_usuario":1}'],
  [
    'facturas null y métodos objeto',
    '{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":"R-30","facturas_afectadas":null,"metodos_pago":{"a":1}}',
  ],
  [
    'facturas texto',
    '{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":"R-31","facturas_afectadas":"F1"}',
  ],
  [
    'refLocal con mayúsculas (misma intercalación)',
    '{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":"r-1"}',
  ],
  ['refLocal con espacio final', '{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":"R-2 "}'],
  [
    'descripción con tildes',
    '{"monto":10,"tipo":1,"fk_usuario":1,"refLocal":"R-32","descripcion":"Año ñandú 😀"}',
  ],
  ['JSON que no es objeto', '[1,2]'],
  ['JSON inválido', '{monto'],
];

const claves = [
  'id',
  'ref',
  'status',
  'message',
  'docContableStatus',
  'docContableMessage',
  'docContableId',
  'tipoDocContable',
];
const norm = (o: Fila) =>
  JSON.stringify(claves.map((k) => (o[k] === null || o[k] === undefined ? null : String(o[k]))));
const respuestas: string[] = [];
let t = 1_796_600_000;
for (const [nombre, json] of casos) {
  t += 7;
  let sp: string;
  const c = await poolSp.getConnection();
  try {
    await c.query('SET timestamp = ?', [t]);
    const [res] = (await c.query('CALL sp_pos_entrada_salida_crear(CAST(? AS JSON))', [
      json,
    ])) as unknown as [Fila[][]];
    sp = norm(res[0]?.[0] ?? {});
  } catch (e) {
    sp = `ERROR ${(e as Error).message}`;
  } finally {
    await c.query('SET timestamp = DEFAULT');
    c.release();
  }
  let ts: string;
  try {
    ts = norm(
      (await new ConsultasPdoLegado(poolNativa as never).sesion(async (s) => {
        await s.ejecutar('SET timestamp = ?', [t]);
        try {
          return (await crearEntradaSalida(s, json)) as unknown as Fila;
        } finally {
          await s.ejecutar('SET timestamp = DEFAULT');
        }
      })) as Fila,
    );
  } catch (e) {
    ts = `ERROR ${(e as Error).message}`;
  }
  if (sp !== ts) respuestas.push(`${nombre}:\n   SP: ${sp}\n   TS: ${ts}`);
  else if (env.VERBOSO) console.log(`${nombre}: ${sp}`);
}

const tablas: Array<[string, string, string]> = [
  ['llx_pos_entrada_salidas', 'id', ''],
  ['llx_integros_recibo_caja', 'rowid', ''],
  ['llx_integros_recibo_caja_movimientos', 'rowid', ''],
  ['llx_integros_comprobantes_egresos', 'rowid', ''],
  ['llx_integros_comprobantes_egresos_movimientos', 'rowid', ''],
  [
    'llx_integros_accounting_bookkeeping',
    'rowid',
    "WHERE doc_type IN ('recibo_caja', 'certificado_egreso')",
  ],
];
const distintas: string[] = [];
let filas = 0;
for (const [tabla, orden, donde] of tablas) {
  const a = await q(poolSp, `SELECT * FROM ${tabla} ${donde} ORDER BY ${orden}`);
  const b = await q(poolTs, `SELECT * FROM ${tabla} ${donde} ORDER BY ${orden}`);
  filas += a.length;
  if (a.length !== b.length) distintas.push(`${tabla}: ${a.length} filas en SP, ${b.length} en TS`);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    for (const k of Object.keys(a[i] ?? {})) {
      if (k === 'tms') continue;
      if (JSON.stringify(a[i]?.[k]) !== JSON.stringify(b[i]?.[k])) {
        distintas.push(
          `${tabla} #${String(a[i]?.[orden])} ${k}: SP=${JSON.stringify(a[i]?.[k]).slice(0, 120)} TS=${JSON.stringify(b[i]?.[k]).slice(0, 120)}`,
        );
      }
    }
  }
}
for (const r of respuestas) console.log(`RESPUESTA DISTINTA ${r}`);
for (const d of distintas.slice(0, 30)) console.log(`DISTINTO ${d}`);
console.log(
  `${casos.length} movimientos: ${casos.length - respuestas.length} respuestas iguales; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias.`,
);
await poolSp.end();
await poolTs.end();
if (poolNativa !== poolTs) await poolNativa.end();
