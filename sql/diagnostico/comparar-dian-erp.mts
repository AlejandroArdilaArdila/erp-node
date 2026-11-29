/**
 * Respuesta de erp-node para actualizarTransaccion y validarDescripciones del
 * JSON DIAN (comparar con comparar-dian-apipos.php). ESCRIBE: solo contra una copia.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { HttpException } = await import('@nestjs/common');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { phpJsonEncode } = await import('../../libs/shared/src/php/json.js');
const { TransaccionesDianRepositorio } =
  await import('../../libs/domain/src/facturacion/transacciones-dian.repositorio.js');
const { TransaccionesDianService } =
  await import('../../libs/domain/src/facturacion/transacciones-dian.service.js');
const env = process.env;
if (!env.LEGACY_DB_NAME?.includes('prueba')) throw new Error('Solo contra una copia.');
const [metodo = 'actualizar', json = '{}'] = process.argv.slice(2);
const entrada = JSON.parse(json) as Record<string, unknown>;
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  port: Number(env.LEGACY_DB_PORT ?? 3306),
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  charset: 'utf8mb4',
  timezone: 'local',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const servicio = new TransaccionesDianService(
  new TransaccionesDianRepositorio(new ConsultasPdoLegado(pool as never)),
  new TransaccionesLegado(db, pool as never),
);
let resultado: unknown;
try {
  resultado =
    metodo === 'actualizar'
      ? await servicio.actualizar(entrada)
      : await servicio.validarDescripciones(Number(entrada.idFactura ?? 0));
} catch (e) {
  if (!(e instanceof HttpException)) throw e;
  resultado = { _status: e.getStatus(), _cuerpo: e.getResponse() };
}
console.log(phpJsonEncode(resultado));
await pool.end();
