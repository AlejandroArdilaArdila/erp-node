/**
 * Compara el JSON DIAN de nota crédito en TypeScript (armarJsonNotaCreditoDian) con el
 * procedimiento sp_pos_dian_armar_json_nc_interna: cada uno en su copia (COPIA_SP / COPIA_TS,
 * idénticas), con la misma hora de sesión, sobre todas las notas crédito; primero regenerando el
 * CUDE y después reusándolo. Compara la respuesta y las tablas que escribe. ESCRIBE: solo copias.
 *
 * Con PREPARAR=1 crea antes, igual en las dos copias y con el procedimiento real
 * (sp_pos_nota_credito_crear), notas con origen total, con origen parcial, sin origen y con
 * numeración local (CUDE sembrado), y amplía el rango de la resolución de notas crédito.
 * EXTRA_SQL='sentencia; sentencia': escenario dirigido, aplicado a las dos copias después.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_nsp COPIA_TS=mercaboy_prueba_nts PREPARAR=1 \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-json-dian-nc.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { armarJsonNotaCreditoDian } =
  await import('../../libs/domain/src/facturacion/venta-pos-json-dian-nc.js');

type Fila = Record<string, unknown>;
const env = process.env;
const [copiaSp, copiaTs] = [env.COPIA_SP ?? '', env.COPIA_TS ?? ''];
if (!copiaSp.includes('prueba') || !copiaTs.includes('prueba') || copiaSp === copiaTs) {
  throw new Error('COPIA_SP y COPIA_TS deben ser dos copias distintas (con "prueba").');
}
const pool = (database: string) =>
  createPool({
    host: env.LEGACY_DB_HOST,
    port: Number(env.LEGACY_DB_PORT ?? 3306),
    user: env.LEGACY_DB_USER,
    password: env.LEGACY_DB_PASSWORD,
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
const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
  ((await p.query(sql, v)) as unknown as [Fila[]])[0];

if (env.PREPARAR === '1') {
  const facturas = (
    await q(
      poolSp,
      `SELECT f.rowid, (SELECT fd.fk_product FROM llx_facturedet fd WHERE fd.fk_facture = f.rowid AND fd.fk_product > 0 LIMIT 1) AS prod
         FROM llx_facture f JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
        WHERE f.type = 0 AND f.fk_statut > 0 AND e.tipo_fac = '1' ORDER BY f.rowid`,
    )
  ).map((f) => ({ id: Number(f.rowid), prod: Number(f.prod) }));
  const llamadas: unknown[][] = [];
  const nc = (o: {
    origen?: number | null;
    soc?: number | null;
    lineas?: unknown;
    tipo?: string | null;
    ref: string;
    local?: boolean;
  }) => [
    o.soc ?? null,
    o.origen ?? null,
    null,
    o.lineas === undefined ? null : JSON.stringify(o.lineas),
    o.tipo ?? null,
    o.ref,
    null,
    null,
    0,
    0,
    null,
    1,
    o.local ? 1 : 0,
    o.local ? 'NCBOY10500' : null,
    o.local ? 10500 : null,
    o.local ? 'cude-local-de-prueba' : null,
    o.local ? 'qr-local' : null,
    null,
    null,
    null,
    o.local ? '2026-11-30T10:11:12.000' : null,
  ];
  for (const [i, f] of facturas.slice(0, 8).entries()) {
    llamadas.push(nc({ origen: f.id, ref: `NC-TOTAL-${i}` }));
  }
  for (const [i, f] of facturas.slice(8, 12).entries()) {
    llamadas.push(
      nc({ origen: f.id, lineas: [{ idProduct: f.prod, cant: 1 }], ref: `NC-PARCIAL-${i}` }),
    );
  }
  for (const [i, f] of facturas.slice(12, 15).entries()) {
    llamadas.push(
      nc({
        soc: 2,
        tipo: '1',
        lineas: [{ idProduct: f.prod, cant: 2, precio: 1000 }],
        ref: `NC-SIN-${i}`,
      }),
    );
  }
  llamadas.push(nc({ origen: facturas[15]?.id, ref: 'NC-LOCAL-0', local: true }));
  for (const p of [poolSp, poolTs]) {
    await q(p, 'UPDATE llx_facturacione_config_creditnote SET a = 99999 WHERE estado = 1');
    let t = 1_796_200_000;
    for (const args of llamadas) {
      const c = await p.getConnection();
      await c.query('SET timestamp = ?', [(t += 1)]);
      await c.query(`CALL sp_pos_nota_credito_crear(${args.map(() => '?').join(', ')})`, args);
      c.release();
    }
  }
  console.log(`${llamadas.length} notas crédito creadas con el procedimiento en las dos copias.`);
}
// EXTRA_SQL: sentencias (separadas por ';') para armar un escenario dirigido en las dos copias,
// después de PREPARAR (p. ej. notas con otros impuestos por línea).
for (const sql of (env.EXTRA_SQL ?? '')
  .split(';')
  .map((x) => x.trim())
  .filter(Boolean)) {
  for (const p of [poolSp, poolTs]) await q(p, sql);
  console.log(`Escenario: ${sql.slice(0, 100)}`);
}

const notas = (await q(poolSp, 'SELECT rowid FROM llx_facture WHERE type = 2 ORDER BY rowid')).map(
  (f) => Number(f.rowid),
);
const respuestas: string[] = [];
let base = 1_796_300_000;
for (const regenerar of [1, 0]) {
  for (const id of notas) {
    base += 1;
    const c = await poolSp.getConnection();
    await c.query('SET timestamp = ?', [base]);
    await c.query('CALL sp_pos_dian_armar_json_nc_interna(?, ?, @s, @m, @c, @q)', [id, regenerar]);
    const [[sp]] = (await c.query('SELECT @s AS s, @m AS m, @c AS c, @q AS q')) as unknown as [
      Fila[],
    ];
    await c.query('SET timestamp = DEFAULT');
    c.release();
    const ts = await new ConsultasPdoLegado(poolTs as never).sesion(async (s) => {
      await s.ejecutar('SET timestamp = ?', [base]);
      const r = await armarJsonNotaCreditoDian(s, id, regenerar);
      await s.ejecutar('SET timestamp = DEFAULT');
      return r;
    });
    const a = JSON.stringify([Number(sp?.s), sp?.m ?? null, sp?.c ?? null, sp?.q ?? null]);
    const b = JSON.stringify(ts);
    if (a !== b) respuestas.push(`nota ${id} (regenerar=${regenerar}):\n   SP: ${a}\n   TS: ${b}`);
  }
}

const tablas: Array<[string, string]> = [
  ['llx_facturacione_config_factura_transaccion_dian', 'rowid'],
  ['llx_facturacione_config_factura_pos_transaccion_dian', 'rowid'],
  ['llx_facturacione_resolucion_factura_dian', 'rowid'],
  ['llx_facture_extrafields', 'fk_object'],
];
const distintas: string[] = [];
let filas = 0;
for (const [t, orden] of tablas) {
  const a = await q(poolSp, `SELECT * FROM ${t} ORDER BY ${orden}`);
  const b = await q(poolTs, `SELECT * FROM ${t} ORDER BY ${orden}`);
  filas += a.length;
  if (a.length !== b.length) distintas.push(`${t}: ${a.length} filas en SP, ${b.length} en TS`);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    for (const k of Object.keys(a[i] ?? {})) {
      if (k === 'tms') continue;
      const x = a[i]?.[k];
      const y = b[i]?.[k];
      const igual =
        k === 'json_dian' && x !== null && y !== null
          ? JSON.stringify(typeof x === 'string' ? JSON.parse(x) : x) ===
            JSON.stringify(typeof y === 'string' ? JSON.parse(y) : y)
          : String(x) === String(y);
      if (!igual) {
        distintas.push(
          `${t} #${String(a[i]?.[orden])} ${k}:\n   SP: ${String(x).slice(0, 300)}\n   TS: ${String(y).slice(0, 300)}`,
        );
      }
    }
  }
}
for (const r of respuestas.slice(0, 15)) console.log(`RESPUESTA DISTINTA ${r}`);
for (const d of distintas.slice(0, 20)) console.log(`DISTINTO ${d}`);
const resumen = await q(
  poolSp,
  `SELECT t.estado, t.estado_descripcion AS d, JSON_EXTRACT(t.json_dian, '$.dataFactura.customizacion_id') IS NOT NULL AS j, COUNT(*) AS n
     FROM llx_facturacione_config_factura_transaccion_dian t JOIN llx_facture f ON f.rowid = t.fk_factura AND f.type = 2
    GROUP BY 1, 2, 3`,
);
console.log(
  `Notas (SP): ${resumen.map((r) => `estado ${String(r.estado)} ${String(r.d)}${Number(r.j) ? ' con JSON' : ''}: ${String(r.n)}`).join('; ')}`,
);
console.log(
  `${notas.length} notas × 2 (regenerar y reusar): ${notas.length * 2 - respuestas.length} respuestas iguales, ${respuestas.length} distintas; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias.`,
);
await poolSp.end();
await poolTs.end();
