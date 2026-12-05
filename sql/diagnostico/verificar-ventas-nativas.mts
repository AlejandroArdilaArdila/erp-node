/**
 * Verifica las ventas y notas crédito hechas por la venta nativa (VENTA_POS_NATIVA) desde una fecha:
 * las reglas que se revisaron a mano en las pruebas de carga, ahora sobre la base real.
 * SOLO LECTURA (transacción READ ONLY con el usuario del cliente). Para correr después de
 * encender el flag o de enrutar el POS, y cuando haya dudas.
 *
 *   ENV_FILE=tenants/mercaboy.env DESDE='2026-11-30 00:00:00' \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/verificar-ventas-nativas.mts
 *
 * Una factura es "nativa" si tiene tareas en llx_erp_tareas_factura (solo las crea erp-node).
 * Graves (código de salida 1): referencia repetida, contador por detrás del mayor número emitido,
 * refLocal repetido, totales de la factura distintos a sus líneas, pago de contado distinto al total,
 * stock distinto a las líneas, asiento sin partida doble. Avisos: huecos de numeración, tareas de
 * la cola atascadas, facturas sin JSON DIAN o sin asientos todavía.
 *
 * Probado (2026-11-30) dañando a propósito una copia: detecta cada caso. La referencia repetida
 * además la impide la base (índice único uk_facture_ref); se revisa igual por si falta en un cliente.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');

type Fila = Record<string, unknown>;
const env = process.env;
const desde = env.DESDE ?? new Date().toISOString().slice(0, 10) + ' 00:00:00';
const maxDetalle = Number(env.DETALLE ?? 10);
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  connectionLimit: 1,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const c = await pool.getConnection();
await c.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
await c.query('START TRANSACTION READ ONLY');
const q = async (sql: string, v: unknown[] = []) =>
  ((await c.query(sql, v)) as unknown as [Fila[]])[0];

// Facturas y notas nativas del periodo.
const NATIVAS = `SELECT DISTINCT t.fk_facture AS id FROM llx_erp_tareas_factura t
                   JOIN llx_facture f ON f.rowid = t.fk_facture
                  WHERE f.datec >= CAST(? AS DATETIME)`;

let graves = 0;
let avisos = 0;
const revisar = (nombre: string, filas: Fila[], grave: boolean, nota = '') => {
  if (filas.length === 0) {
    console.log(`OK     ${nombre}`);
    return;
  }
  if (grave) graves += filas.length;
  else avisos += filas.length;
  console.log(
    `${grave ? 'GRAVE ' : 'AVISO '} ${nombre}: ${filas.length}${nota ? ` (${nota})` : ''}`,
  );
  for (const f of filas.slice(0, maxDetalle)) console.log(`         ${JSON.stringify(f)}`);
};

const [resumen] = await q(
  `SELECT COUNT(*) AS nativas, SUM(f.type = 0) AS facturas, SUM(f.type = 2) AS notas,
          SUM(f.fk_statut = 0) AS borradores, MIN(f.datec) AS primera, MAX(f.datec) AS ultima
     FROM llx_facture f WHERE f.rowid IN (${NATIVAS})`,
  [desde],
);
console.log(`Ventas nativas desde ${desde}: ${JSON.stringify(resumen)}\n`);

// 1. Numeración
revisar(
  'Referencias repetidas (todas las facturas del periodo)',
  await q(
    `SELECT ref, COUNT(*) AS veces, GROUP_CONCAT(rowid) AS ids FROM llx_facture
      WHERE datec >= CAST(? AS DATETIME) AND ref NOT LIKE '(PROV%' GROUP BY ref HAVING COUNT(*) > 1`,
    [desde],
  ),
  true,
);
const contadores = await q(
  `SELECT c.prefijo, c.ultimo,
          (SELECT MAX(CAST(SUBSTRING(f.ref, CHAR_LENGTH(c.prefijo) + 1) AS UNSIGNED)) FROM llx_facture f
            WHERE f.ref LIKE CONCAT(c.prefijo, '%')
              AND SUBSTRING(f.ref, CHAR_LENGTH(c.prefijo) + 1) REGEXP '^[0-9]+$') AS mayor_emitido
     FROM llx_erp_consecutivos c`,
);
revisar(
  'Contador por detrás del mayor número emitido',
  contadores.filter((f) => Number(f.ultimo) < Number(f.mayor_emitido ?? 0)),
  true,
  'el próximo número chocaría; erp-node se resincroniza, pero indica que otro sistema numeró por fuera',
);
const huecos: Fila[] = [];
for (const ct of contadores) {
  const nums = (
    await q(
      `SELECT CAST(SUBSTRING(f.ref, CHAR_LENGTH(?) + 1) AS UNSIGNED) AS n FROM llx_facture f
        WHERE f.rowid IN (${NATIVAS}) AND f.ref LIKE CONCAT(?, '%')
          AND SUBSTRING(f.ref, CHAR_LENGTH(?) + 1) REGEXP '^[0-9]+$' ORDER BY n`,
      [ct.prefijo, desde, ct.prefijo, ct.prefijo],
    )
  ).map((f) => Number(f.n));
  for (let i = 1; i < nums.length; i++) {
    const anterior = nums[i - 1] as number;
    const actual = nums[i] as number;
    if (actual - anterior > 1) {
      const [otro] = await q(
        `SELECT COUNT(*) AS n FROM llx_facture WHERE ref IN (${Array.from(
          { length: Math.min(actual - anterior - 1, 50) },
          () => '?',
        ).join(', ')})`,
        Array.from(
          { length: Math.min(actual - anterior - 1, 50) },
          (_, k) => `${String(ct.prefijo)}${anterior + 1 + k}`,
        ),
      );
      // Los números intermedios usados por apipos o Dolibarr no son huecos.
      if (Number(otro?.n) < actual - anterior - 1) {
        huecos.push({ prefijo: ct.prefijo, entre: anterior, y: actual });
      }
    }
  }
}
revisar('Huecos de numeración entre ventas nativas', huecos, false, 'H1: el contador no rellena');

// 2. Idempotencia
revisar(
  'refLocal repetido en facturas de venta',
  await q(
    `SELECT e.ref_local, COUNT(*) AS veces, GROUP_CONCAT(f.rowid) AS ids
       FROM llx_facture f JOIN llx_facture_extrafields e ON e.fk_object = f.rowid
      WHERE f.type = 0 AND f.datec >= CAST(? AS DATETIME) AND IFNULL(e.ref_local, '') <> ''
      GROUP BY e.ref_local HAVING COUNT(*) > 1`,
    [desde],
  ),
  true,
);

// 3. Totales, pagos y stock
revisar(
  'Total de la factura distinto a la suma de sus líneas (más de 1)',
  await q(
    `SELECT f.rowid, f.ref, f.total_ttc, SUM(fd.total_ttc) AS lineas
       FROM llx_facture f JOIN llx_facturedet fd ON fd.fk_facture = f.rowid
      WHERE f.rowid IN (${NATIVAS}) AND f.fk_statut > 0
      GROUP BY f.rowid, f.ref, f.total_ttc HAVING ABS(f.total_ttc - SUM(fd.total_ttc)) > 1`,
    [desde],
  ),
  true,
);
revisar(
  'Venta de contado pagada con pagos distintos al total (más de 1)',
  await q(
    `SELECT f.rowid, f.ref, f.total_ttc, IFNULL(SUM(pf.amount), 0) AS pagado
       FROM llx_facture f LEFT JOIN llx_paiement_facture pf ON pf.fk_facture = f.rowid
      WHERE f.rowid IN (${NATIVAS}) AND f.type = 0 AND f.paye = 1
      GROUP BY f.rowid, f.ref, f.total_ttc HAVING ABS(f.total_ttc - IFNULL(SUM(pf.amount), 0)) > 1`,
    [desde],
  ),
  true,
);
revisar(
  'Venta con stock distinto a sus líneas (por producto)',
  await q(
    `SELECT x.fk_facture, x.fk_product, x.lineas, IFNULL(m.movido, 0) AS movido
       FROM (SELECT fd.fk_facture, fd.fk_product, SUM(fn_pos_stock_cant(fd.qty)) AS lineas
               FROM llx_facturedet fd
              WHERE fd.fk_facture IN (${NATIVAS}) AND fd.qty > 0 AND fd.fk_product IS NOT NULL
              GROUP BY fd.fk_facture, fd.fk_product) x
       JOIN llx_facture f ON f.rowid = x.fk_facture AND f.type = 0 AND f.fk_statut > 0
       LEFT JOIN (SELECT fk_origin, fk_product, -SUM(value) AS movido FROM llx_stock_mouvement
                   WHERE origintype = 'facture' GROUP BY fk_origin, fk_product) m
              ON m.fk_origin = x.fk_facture AND m.fk_product = x.fk_product
      WHERE ABS(x.lineas - IFNULL(m.movido, 0)) > 0.0001`,
    [desde],
  ),
  true,
);

// 4. Contabilidad y DIAN
revisar(
  'Asiento sin partida doble',
  await q(
    `SELECT b.doc_type, b.piece_num, ROUND(SUM(b.debit)) AS debito, ROUND(SUM(b.credit)) AS credito
       FROM llx_integros_accounting_bookkeeping b
      WHERE b.doc_type IN ('customer_invoice', 'credit_note_customer') AND b.piece_num IN (${NATIVAS})
      GROUP BY b.doc_type, b.piece_num HAVING ROUND(SUM(b.debit)) <> ROUND(SUM(b.credit))`,
    [desde],
  ),
  true,
);
revisar(
  'Tareas de la cola pendientes con 3 o más intentos',
  await q(
    `SELECT fk_facture, tipo, intentos, proximo_intento, LEFT(ultimo_error, 120) AS error
       FROM llx_erp_tareas_factura WHERE estado = 0 AND intentos >= 3 AND fk_facture IN (${NATIVAS})
      ORDER BY intentos DESC`,
    [desde],
  ),
  false,
  'revisar ultimo_error: la venta está guardada, falta su contabilidad o su JSON DIAN',
);
revisar(
  'Facturas validadas sin transacción DIAN (JSON)',
  await q(
    `SELECT f.rowid, f.ref FROM llx_facture f
      WHERE f.rowid IN (${NATIVAS}) AND f.fk_statut > 0 AND f.ref NOT LIKE '(PROV%'
        AND NOT EXISTS (SELECT 1 FROM llx_facturacione_config_factura_transaccion_dian t WHERE t.fk_factura = f.rowid)
        AND NOT EXISTS (SELECT 1 FROM llx_facturacione_config_factura_pos_transaccion_dian t WHERE t.fk_factura = f.rowid)`,
    [desde],
  ),
  false,
  'si su tarea json_dian sigue pendiente, la cola la reintenta',
);
const [sinAsiento] = await q(
  `SELECT COUNT(*) AS n FROM llx_facture f
    WHERE f.rowid IN (${NATIVAS}) AND f.fk_statut > 0
      AND NOT EXISTS (SELECT 1 FROM llx_integros_accounting_bookkeeping b
                       WHERE b.piece_num = f.rowid AND b.doc_type IN ('customer_invoice', 'credit_note_customer'))`,
  [desde],
);
console.log(`INFO   Facturas validadas sin asientos todavía: ${String(sinAsiento?.n)}`);
const cola = await q(
  `SELECT tipo, estado, COUNT(*) AS n FROM llx_erp_tareas_factura
    WHERE fk_facture IN (${NATIVAS}) GROUP BY tipo, estado ORDER BY tipo, estado`,
  [desde],
);
console.log(`INFO   Cola (estado 0 = pendiente, 1 = hecha): ${JSON.stringify(cola)}`);

await c.query('ROLLBACK');
c.release();
await pool.end();
console.log(
  `\n${graves === 0 ? 'Sin problemas graves.' : `${graves} problemas GRAVES.`} ${avisos} avisos.`,
);
process.exitCode = graves === 0 ? 0 : 1;
