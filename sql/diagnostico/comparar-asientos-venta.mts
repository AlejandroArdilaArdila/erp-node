/**
 * Compara los asientos contables en TypeScript (generarAsientosContables) con el procedimiento
 * sp_pos_generar_asientos_contables: cada uno en su copia (COPIA_SP / COPIA_TS, idénticas), con
 * la misma hora de sesión y dentro de una transacción (como los llama la cola de la venta, rama
 * SAVEPOINT). Tres pasadas sobre todas las facturas: factura de venta, factura con
 * INTEGROS_CONTADO_BANCO_AUTO = 1 (asiento de caja) y como nota crédito (p_es_nota_credito = 1).
 * Compara la respuesta, llx_integros_accounting_bookkeeping y llx_facture_extrafields.
 * ESCRIBE: solo copias. Con PREPARAR=1 completa antes la configuración contable para que haya
 * asientos completos (cartera, cuentas de los medios de pago, retenciones, autorretenciones).
 * EXTRA_SQL='sentencia; sentencia': escenario dirigido, aplicado a las dos copias después.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     COPIA_SP=mercaboy_prueba_asp COPIA_TS=mercaboy_prueba_ats PREPARAR=1 \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-asientos-venta.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { generarAsientosContables } =
  await import('../../libs/domain/src/facturacion/venta-pos-asientos.js');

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
const pools = [poolSp, poolTs];
const q = async (p: typeof poolSp, sql: string, v: unknown[] = []) =>
  ((await p.query(sql, v)) as unknown as [Fila[]])[0];

const facturas = (
  await q(poolSp, 'SELECT rowid FROM llx_facture WHERE type = 0 ORDER BY rowid')
).map((f) => Number(f.rowid));

if (env.PREPARAR === '1') {
  for (const p of pools) {
    // Cuentas contables en los medios de pago (menos el 5: queda un caso sin cuenta).
    await q(
      p,
      "UPDATE llx_bank_account SET account_number = '11050501' WHERE IFNULL(account_number, '') = '' AND rowid <> 5",
    );
    // Cartera, retenciones y autorretenciones en las plantillas de factura (2) y nota crédito (4), contribuyente 3.
    // Una cuenta por grupo solo si la plantilla no tiene ninguna de ese grupo.
    const cuentas: Array<[number, number, string, string]> = [
      [2, 3, '130505', 'D'],
      [4, 3, '130505', 'C'],
      [2, 3, '13551510', 'D'],
      [2, 3, '13551701', 'D'],
      [2, 3, '13551801', 'D'],
      [4, 3, '13551510', 'C'],
      [4, 3, '13551801', 'C'],
    ];
    for (const [tipoDoc, contrib, cuenta, nat] of cuentas) {
      await q(
        p,
        `INSERT INTO llx_integros_plantillas_contables_cuentas (fk_plantilla, tipo_doc, tipo_contribuyente, forma_pago, cuenta, naturaleza)
         SELECT DISTINCT pc.fk_plantilla, ?, ?, 0, ?, ? FROM llx_integros_plantillas_contables_cuentas pc
          WHERE pc.tipo_doc = ? AND pc.tipo_contribuyente = ? AND NOT EXISTS (
            SELECT 1 FROM (SELECT pc2.fk_plantilla, cc2.fk_grupo_cuenta FROM llx_integros_plantillas_contables_cuentas pc2
                             JOIN llx_cuentas_contables cc2 ON cc2.codigo = pc2.cuenta
                            WHERE pc2.tipo_doc = ? AND pc2.tipo_contribuyente = ?) x
             WHERE x.fk_plantilla = pc.fk_plantilla
               AND x.fk_grupo_cuenta = (SELECT fk_grupo_cuenta FROM llx_cuentas_contables WHERE codigo = ?))`,
        [tipoDoc, contrib, cuenta, nat, tipoDoc, contrib, tipoDoc, contrib, cuenta],
      );
    }
    await q(
      p,
      "DELETE FROM llx_const WHERE name IN ('MAIN_INFO_AUTORETENCION', 'MAIN_INFO_AUTORETEFUENTE', 'MAIN_INFO_AUTORETEICA')",
    );
    await q(
      p,
      `INSERT INTO llx_const (name, entity, value, type, visible) VALUES
         ('MAIN_INFO_AUTORETENCION', 1, '-1', 'chaine', 0), ('MAIN_INFO_AUTORETEFUENTE', 1, '2', 'chaine', 0),
         ('MAIN_INFO_AUTORETEICA', 1, '1', 'chaine', 0)`,
    );
    // Retenciones: en la factura (no cuadran con las líneas) y en las líneas (cuadran).
    const [a, b, c, d] = facturas.slice(-12, -8);
    await q(
      p,
      'UPDATE llx_facture_extrafields SET retefuente = 2500, reteiva = 150.5, reteica = 41.4 WHERE fk_object = ?',
      [a],
    );
    await q(
      p,
      `INSERT INTO llx_facturedet_extrafields (fk_object, retefuente, ica, reteiva)
       SELECT rowid, ROUND(total_ht * 0.025, 2), 0, 0 FROM llx_facturedet WHERE fk_facture = ?
       ON DUPLICATE KEY UPDATE retefuente = VALUES(retefuente)`,
      [b],
    );
    await q(p, 'UPDATE llx_facture_extrafields SET retefuente = 99999999 WHERE fk_object = ?', [c]);
    // Pago con un método sin cuenta y otro de categoría CREDITO.
    await q(
      p,
      `UPDATE llx_facture_extrafields SET metodoPago = '[{"idMetodo": 0, "valor": 10}, {"idMetodo": 5, "valor": 1000}]' WHERE fk_object = ?`,
      [d],
    );
    await q(
      p,
      'UPDATE llx_societe_extrafields SET clasificacion_tributaria = 3 WHERE fk_object = 2',
    );
    // Asiento de caja (con INTEGROS_CONTADO_BANCO_AUTO): cuenta y plazo de contado en la mitad de las facturas.
    await q(p, 'UPDATE llx_facture SET fk_account = 12, fk_cond_reglement = 1 WHERE rowid IN (?)', [
      facturas.filter((_, i) => i % 2 === 0),
    ]);
  }
  console.log('Configuración contable preparada.');
}
// EXTRA_SQL: sentencias (separadas por ';') para armar un escenario dirigido en las dos copias,
// después de PREPARAR (p. ej. dejar una plantilla sin cuenta de ingreso o de IVA).
for (const sql of (env.EXTRA_SQL ?? '')
  .split(';')
  .map((x) => x.trim())
  .filter(Boolean)) {
  for (const p of [poolSp, poolTs]) await q(p, sql);
  console.log(`Escenario: ${sql}`);
}

const respuestas: string[] = [];
let llamadas = 0;
const estados = new Map<string, number>();
const pasadas: Array<[string, number, string]> = [
  ['factura', 0, '0'],
  ['factura con caja automática', 0, '1'],
  ['nota crédito', 1, '0'],
];
let base = 1_796_100_000;
for (const [nombre, nc, cajaAuto] of pasadas) {
  for (const p of pools) {
    await q(p, "DELETE FROM llx_const WHERE name = 'INTEGROS_CONTADO_BANCO_AUTO'");
    await q(
      p,
      "INSERT INTO llx_const (name, entity, value, type, visible) VALUES ('INTEGROS_CONTADO_BANCO_AUTO', 1, ?, 'chaine', 0)",
      [cajaAuto],
    );
  }
  for (const id of facturas) {
    base += 1;
    const c = await poolSp.getConnection();
    await c.query('SET timestamp = ?', [base]);
    await c.query('START TRANSACTION');
    await c.query(
      "CALL sp_pos_generar_asientos_contables(?, 'Validación de factura de cliente', 1, ?, 0, @s, @m)",
      [id, nc],
    );
    await c.query('COMMIT');
    const [[sp]] = (await c.query('SELECT @s AS s, @m AS m')) as unknown as [Fila[]];
    await c.query('SET timestamp = DEFAULT');
    c.release();
    const ts = await new ConsultasPdoLegado(poolTs as never).sesion(async (s) => {
      await s.ejecutar('SET timestamp = ?', [base]);
      await s.iniciar();
      const r = await generarAsientosContables(s, id, 'Validación de factura de cliente', 1, nc);
      await s.confirmar();
      await s.ejecutar('SET timestamp = DEFAULT');
      return r;
    });
    llamadas++;
    const a = JSON.stringify([Number(sp?.s), sp?.m ?? null]);
    const b = JSON.stringify(ts);
    const clave = `${nombre}: ${
      Number(sp?.s) === 1
        ? 'OK'
        : String(sp?.m ?? '')
            .replace(/\[[^\]]*\]/g, '[…]')
            .slice(0, 70)
    }`;
    estados.set(clave, (estados.get(clave) ?? 0) + 1);
    if (a !== b) respuestas.push(`${nombre}, factura ${id}:\n   SP: ${a}\n   TS: ${b}`);
  }
}

const tablas: Array<[string, string]> = [
  ['llx_integros_accounting_bookkeeping', 'rowid'],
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
      if (String(a[i]?.[k]) !== String(b[i]?.[k])) {
        distintas.push(
          `${t} #${String(a[i]?.[orden])} ${k}: SP=${String(a[i]?.[k]).slice(0, 120)} TS=${String(b[i]?.[k]).slice(0, 120)}`,
        );
      }
    }
  }
}
for (const r of respuestas.slice(0, 15)) console.log(`RESPUESTA DISTINTA ${r}`);
for (const d of distintas.slice(0, 30)) console.log(`DISTINTO ${d}`);
console.log('Resultados (procedimiento):');
for (const [k, n] of [...estados].sort()) console.log(`  ${n.toString().padStart(3)} × ${k}`);
const [bal] = await q(
  poolTs,
  'SELECT COUNT(*) AS n, ROUND(SUM(debit)) AS d, ROUND(SUM(credit)) AS c FROM llx_integros_accounting_bookkeeping',
);
console.log(
  `Libro (TS): ${String(bal?.n)} filas, débito ${String(bal?.d)}, crédito ${String(bal?.c)}`,
);
console.log(
  `${llamadas} llamadas: ${llamadas - respuestas.length} respuestas iguales, ${respuestas.length} distintas; ${filas} filas en ${tablas.length} tablas, ${distintas.length} diferencias.`,
);
await poolSp.end();
await poolTs.end();
