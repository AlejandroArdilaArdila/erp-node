/**
 * B37: repara las facturas POS validadas cuyas líneas quedaron sin totales
 * (total_ht/total_tva/total_ttc NULL) y por eso con total 0 aunque se cobraron.
 *
 * Por factura, en una transacción:
 *  1. completa los totales de las líneas con la regla del POS (base con IVA, pesos
 *     enteros; la misma de completarTotales en venta-pos.parametros.ts, verificada
 *     contra las líneas que sí traen totales);
 *  2. recalcula los totales de la factura (sp_pos_recalcular_totales_factura, como la venta);
 *  3. verifica que el total con IVA sea EXACTAMENTE lo cobrado; si no, deshace.
 * Después del COMMIT vuelve a armar el JSON DIAN (sp_pos_dian_armar_json_factura_interna),
 * que reutiliza el CUFE ya sembrado. Solo toca facturas SIN enviar a la DIAN.
 *
 * Sin --aplicar solo muestra lo que haría.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     [LEGACY_DB_NAME=…] [MYSQL_SOCKET=/var/lib/mysql/mysql.sock] npx tsx --tsconfig tsconfig.json sql/diagnostico/reparar-totales-b37.mts [--aplicar]
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');

const aplicar = process.argv.includes('--aplicar');
const env = process.env;
// MYSQL_SOCKET: conectarse por socket (el administrador de MySQL solo entra así).
const pool = createPool({
  ...(env.MYSQL_SOCKET
    ? { socketPath: env.MYSQL_SOCKET }
    : { host: env.LEGACY_DB_HOST, port: Number(env.LEGACY_DB_PORT ?? 3306) }),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  connectionLimit: 2,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const consultas = new ConsultasPdoLegado(pool as never);

/** Totales de la línea con la regla del POS, en SQL (MySQL redondea la mitad hacia afuera). */
const TOTALES_LINEAS = `
  UPDATE llx_facturedet
     SET total_ttc = ROUND(subprice_ttc * qty * (1 - IFNULL(remise_percent, 0) / 100)),
         total_ht = ROUND(total_ttc / (1 + tva_tx / 100)),
         total_tva = total_ttc - total_ht,
         multicurrency_total_ttc = total_ttc,
         multicurrency_total_ht = total_ht,
         multicurrency_total_tva = total_tva
   WHERE fk_facture = ? AND total_ttc IS NULL AND total_ht IS NULL AND total_tva IS NULL
     AND subprice_ttc IS NOT NULL AND tva_tx > -100`;

const [facturas] = (await pool.query(
  `SELECT f.rowid, f.ref, f.datef, f.total_ttc,
          (SELECT COUNT(*) FROM llx_facturedet d WHERE d.fk_facture = f.rowid AND d.total_ttc IS NULL) AS lineas_sin_total,
          (SELECT COUNT(*) FROM llx_facturedet d WHERE d.fk_facture = f.rowid) AS lineas,
          (SELECT IFNULL(SUM(pf.amount), 0) FROM llx_paiement_facture pf WHERE pf.fk_facture = f.rowid) AS pagado,
          (SELECT CAST(SUM(ROUND(d.subprice_ttc * d.qty * (1 - IFNULL(d.remise_percent, 0) / 100))) AS DECIMAL(24,8))
             FROM llx_facturedet d WHERE d.fk_facture = f.rowid AND d.total_ttc IS NULL) AS calculado_sin_total,
          (SELECT IFNULL(SUM(d.total_ttc), 0) FROM llx_facturedet d WHERE d.fk_facture = f.rowid AND d.total_ttc IS NOT NULL) AS ya_con_total,
          (SELECT t.estado FROM llx_facturacione_config_factura_transaccion_dian t WHERE t.fk_factura = f.rowid LIMIT 1) AS estado_dian
     FROM llx_facture f
    WHERE f.type = 0 AND f.fk_statut > 0
      AND EXISTS (SELECT 1 FROM llx_facturedet d WHERE d.fk_facture = f.rowid AND d.total_ttc IS NULL)
    ORDER BY f.rowid`,
)) as unknown as [Array<Record<string, string | number | null>>];

console.log(
  `${facturas.length} facturas validadas con líneas sin totales (${aplicar ? 'APLICANDO' : 'solo revisión, use --aplicar'}).`,
);
let reparadas = 0;
const omitidas: string[] = [];
for (const f of facturas) {
  const esperado = Number(f.calculado_sin_total) + Number(f.ya_con_total);
  const cuadra = Math.abs(esperado - Number(f.pagado)) < 0.005;
  const enviada =
    f.estado_dian !== null && String(f.estado_dian) !== '-1' && String(f.estado_dian) !== '0';
  const linea = `${String(f.ref)} (${String(f.datef)}): ${String(f.lineas_sin_total)}/${String(f.lineas)} líneas sin total; total ${String(f.total_ttc)} → ${esperado}; cobrado ${String(f.pagado)}; DIAN estado ${String(f.estado_dian)}`;
  if (!cuadra || enviada) {
    omitidas.push(
      `${linea} — OMITIDA: ${!cuadra ? 'el cálculo no cuadra con lo cobrado' : 'ya enviada a la DIAN'}`,
    );
    continue;
  }
  if (!aplicar) {
    console.log(`  ${linea}`);
    continue;
  }
  const resultado = await consultas.sesion(async (s) => {
    await s.iniciar();
    await s.ejecutar(TOTALES_LINEAS, [f.rowid]);
    const [, , ttc] = await s.llamar('sp_pos_recalcular_totales_factura', [f.rowid, 1], 4);
    if (Math.abs(Number(ttc) - Number(f.pagado)) >= 0.005) {
      await s.deshacer();
      return `NO cuadra después de recalcular (${String(ttc)}): se deshizo`;
    }
    await s.confirmar();
    const [stDian, msgDian] = await s.llamar(
      'sp_pos_dian_armar_json_factura_interna',
      [f.rowid, 0],
      4,
    );
    return `total ${String(ttc)}; JSON DIAN status ${String(stDian)} ${String(msgDian ?? '')}`.trim();
  });
  if (resultado.startsWith('NO')) omitidas.push(`${linea} — ${resultado}`);
  else reparadas++;
  console.log(`  ${linea} → ${resultado}`);
}
for (const o of omitidas) console.log(`  ${o}`);
console.log(
  `${aplicar ? 'Reparadas' : 'Para reparar'}: ${aplicar ? reparadas : facturas.length - omitidas.length}; omitidas: ${omitidas.length}.`,
);
await pool.end();
