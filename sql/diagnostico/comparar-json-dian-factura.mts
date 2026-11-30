/**
 * Compara el JSON DIAN de factura en TypeScript (armarJsonFacturaDian) con el procedimiento
 * sp_pos_dian_armar_json_factura_interna: cada uno en su copia (COPIA_SP / COPIA_TS, idénticas),
 * con la misma hora de sesión, sobre todas las facturas electrónicas y POS; primero regenerando
 * el CUFE y después reusándolo. Compara la respuesta y las tablas que escribe (transacciones
 * DIAN, resoluciones de factura, extrafields). llx_facturacione_dian_debug_log difiere a
 * propósito (S24: sin secretos). ESCRIBE: solo copias. Con PREPARAR=1 arma casos antes.
 * EXTRA_SQL='sentencia; sentencia': escenario dirigido, aplicado a las dos copias después.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_jsp COPIA_TS=mercaboy_prueba_jts PREPARAR=1 \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-json-dian-factura.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { armarJsonFacturaDian } =
  await import('../../libs/domain/src/facturacion/venta-pos-json-dian.js');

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
  for (const p of [poolSp, poolTs]) {
    const ids = (
      await q(
        p,
        `SELECT f.rowid FROM llx_facture f JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
          WHERE f.type = 0 AND e.tipo_fac IN ('1', '2') AND f.ref NOT LIKE '(PROV%' ORDER BY f.rowid`,
      )
    ).map((f) => Number(f.rowid));
    const [a, b, c, d, e] = ids.slice(-5);
    await q(
      p,
      "UPDATE llx_societe SET siret = 'cc ' WHERE rowid = (SELECT fk_soc FROM llx_facture WHERE rowid = ?)",
      [a],
    );
    await q(
      p,
      'UPDATE llx_facture_extrafields SET retefuente = 2500, reteiva = 150.5, reteica = 41.4, nota_facturacion = NULL WHERE fk_object = ?',
      [b],
    );
    await q(
      p,
      "UPDATE llx_facture SET ref_client = ' OC-77 ', note_public = '<p>Gracias &amp; vuelva</p>' WHERE rowid = ?",
      [b],
    );
    const [ctc] = await q(p, 'SELECT rowid FROM llx_socpeople ORDER BY rowid LIMIT 1');
    if (ctc)
      await q(p, 'UPDATE llx_facture_extrafields SET contacto = ? WHERE fk_object = ?', [
        String(ctc.rowid),
        c,
      ]);
    await q(
      p,
      `UPDATE llx_facture_extrafields SET metodoPago = '[{"idMetodo": 2, "valor": 1000, "dian": "48"}, {"idMetodo": 6, "valor": 50, "dian": "10"}]'
        WHERE fk_object = ?`,
      [c],
    );
    await q(
      p,
      'UPDATE llx_facture SET fk_account = 2, fk_cond_reglement = 2, date_lim_reglement = DATE_ADD(datef, INTERVAL 30 DAY) WHERE rowid = ?',
      [d],
    );
    await q(p, "UPDATE llx_facture_extrafields SET metodoPago = 'no es json' WHERE fk_object = ?", [
      d,
    ]);
    await q(p, 'UPDATE llx_facturedet SET tva_tx = 7 WHERE fk_facture = ? ORDER BY rowid LIMIT 1', [
      e,
    ]);
  }
  console.log('Casos preparados en las 5 últimas facturas.');
}
// EXTRA_SQL: sentencias (separadas por ';') para armar un escenario dirigido en las dos copias,
// después de PREPARAR (p. ej. líneas con descuentos o con otros impuestos).
for (const sql of (env.EXTRA_SQL ?? '')
  .split(';')
  .map((x) => x.trim())
  .filter(Boolean)) {
  for (const p of [poolSp, poolTs]) await q(p, sql);
  console.log(`Escenario: ${sql.slice(0, 100)}`);
}

const facturas = (
  await q(
    poolSp,
    `SELECT f.rowid FROM llx_facture f JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
      WHERE f.type = 0 ORDER BY f.rowid`,
  )
).map((f) => Number(f.rowid));

const respuestas: string[] = [];
const ahora = 1_796_050_000; // hora fija de la sesión (SET timestamp) en las dos copias
for (const regenerar of [1, 0]) {
  for (const id of facturas) {
    const cSp = await poolSp.getConnection();
    await cSp.query('SET timestamp = ?', [ahora + id]);
    await cSp.query('CALL sp_pos_dian_armar_json_factura_interna(?, ?, @s, @m, @c, @q)', [
      id,
      regenerar,
    ]);
    const [[sp]] = (await cSp.query('SELECT @s AS s, @m AS m, @c AS c, @q AS q')) as unknown as [
      Fila[],
    ];
    cSp.release();
    const ts = await new ConsultasPdoLegado(poolTs as never).sesion(async (s) => {
      await s.ejecutar('SET timestamp = ?', [ahora + id]);
      const r = await armarJsonFacturaDian(s, id, regenerar);
      await s.ejecutar('SET timestamp = DEFAULT');
      return r;
    });
    const a = JSON.stringify([Number(sp?.s), sp?.m ?? null, sp?.c ?? null, sp?.q ?? null]);
    const b = JSON.stringify(ts);
    if (a !== b)
      respuestas.push(`factura ${id} (regenerar=${regenerar}):\n   SP: ${a}\n   TS: ${b}`);
  }
}

const tablas = [
  'llx_facturacione_config_factura_transaccion_dian',
  'llx_facturacione_config_factura_pos_transaccion_dian',
  'llx_facturacione_resolucion_factura_dian',
  'llx_facturacione_resolucion_factura_pos_dian',
  'llx_facture_extrafields',
];
const distintas: string[] = [];
let filas = 0;
for (const t of tablas) {
  const orden = t === 'llx_facture_extrafields' ? 'fk_object' : 'rowid';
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
        k === 'json_dian'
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
for (const r of respuestas.slice(0, 20)) console.log(`RESPUESTA DISTINTA ${r}`);
for (const d of distintas.slice(0, 30)) console.log(`DISTINTO ${d}`);
const estados = await q(
  poolTs,
  `SELECT estado, estado_descripcion, COUNT(*) AS n FROM (
     SELECT estado, estado_descripcion FROM llx_facturacione_config_factura_transaccion_dian
     UNION ALL SELECT estado, estado_descripcion FROM llx_facturacione_config_factura_pos_transaccion_dian) x
    GROUP BY estado, estado_descripcion`,
);
console.log(
  `Estados de las transacciones (TS): ${estados.map((e) => `${String(e.estado)}/${String(e.estado_descripcion)}: ${String(e.n)}`).join(', ')}`,
);
console.log(
  `${facturas.length} facturas × 2 (regenerar y reusar): ${facturas.length * 2 - respuestas.length} respuestas iguales, ${respuestas.length} distintas; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias.`,
);
await poolSp.end();
await poolTs.end();
