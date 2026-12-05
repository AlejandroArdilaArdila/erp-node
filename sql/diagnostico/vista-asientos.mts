/**
 * Diagnóstico (solo copias): asientos que generaría venta-pos-asientos.ts para unas facturas, dentro
 * de una transacción que se deshace. COPIA=mercaboy_prueba_… FACTURAS=3638,3643
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/vista-asientos.mts
 */
import { createPool } from 'mysql2/promise';
import { ConsultasPdoLegado } from '../../libs/database/src/legacy/consultas-pdo.js';
import { generarAsientosContables } from '../../libs/domain/src/facturacion/venta-pos-asientos.js';

const copia = process.env.COPIA ?? '';
if (!copia.includes('prueba')) throw new Error('COPIA debe ser una base de prueba');
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  dateStrings: true,
  supportBigNumbers: true,
  bigNumberStrings: true,
  user: process.env.LEGACY_DB_USER,
  password: process.env.LEGACY_DB_PASSWORD,
  database: copia,
});
const pdo = new ConsultasPdoLegado(pool as never);
for (const id of (process.env.FACTURAS ?? '').split(',').map(Number)) {
  await pdo.sesion(async (s) => {
    await s.iniciar();
    const r = await generarAsientosContables(s, id, 'Vista previa', 1, 0);
    const filas = await s.filas(
      `SELECT numero_compte, label_compte, fk_tercero, debit, credit FROM llx_integros_accounting_bookkeeping
       WHERE doc_type = 'customer_invoice' AND piece_num = ? ORDER BY rowid`,
      [id],
    );
    await s.deshacer();
    console.log(id, r);
    console.table(filas);
  });
}
await pool.end();
