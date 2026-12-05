/**
 * Compara facturasVencidasJson / estadoCupoCreditoJson (TypeScript) con los procedimientos
 * sp_pos_facturas_vencidas / sp_pos_estado_cupo_credito para todos los clientes con facturas,
 * en una copia (solo lectura). La venta POS hoy no los alcanza (nadie llama a
 * sp_pos_validar_cupo_credito), así que se prueban directo.
 *
 *   env -u LEGACY_DB_USER -u LEGACY_DB_PASSWORD -u LEGACY_DB_HOST ENV_FILE=tenants/mercaboy.env \
 *     LEGACY_DB_NAME=mercaboy_prueba_gts npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-cartera-venta.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { estadoCupoCreditoJson, facturasVencidasJson } =
  await import('../../libs/domain/src/facturacion/venta-pos-pasos.js');

const env = process.env;
const BASE = env.LEGACY_DB_NAME ?? '';
if (!BASE.includes('prueba')) throw new Error('LEGACY_DB_NAME debe ser una copia de prueba.');
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: BASE,
  connectionLimit: 2,
  charset: 'utf8mb4',
});
const consultas = new ConsultasPdoLegado(pool as never);
const clientes = (
  await consultas.filas(
    'SELECT DISTINCT fk_soc AS id FROM llx_facture UNION SELECT 0 UNION SELECT -1 UNION SELECT 999999 ORDER BY id',
  )
).map((f) => Number(f.id));
let iguales = 0;
const distintos: string[] = [];
await consultas.sesion(async (s) => {
  for (const id of clientes) {
    for (const [proc, fn] of [
      ['sp_pos_facturas_vencidas', facturasVencidasJson],
      ['sp_pos_estado_cupo_credito', estadoCupoCreditoJson],
    ] as const) {
      const [sp] = await s.llamar(proc, [id], 1);
      const ts = await fn(s, id);
      const a = typeof sp === 'string' ? sp : JSON.stringify(sp);
      if (a === ts) iguales++;
      else distintos.push(`${proc}(${id}):\n   SP: ${a.slice(0, 300)}\n   TS: ${ts.slice(0, 300)}`);
    }
  }
});
for (const d of distintos) console.log(`DISTINTO ${d}`);
console.log(`${clientes.length} clientes × 2: ${iguales} iguales, ${distintos.length} distintos.`);
await pool.end();
