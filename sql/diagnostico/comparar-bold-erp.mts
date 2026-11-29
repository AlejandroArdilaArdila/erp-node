/**
 * erp-node (BoldService) para validación, estado y webhook de Bold, sin llamar
 * a Bold (comparar con comparar-bold-apipos.php). Solo contra una copia.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { validarEnv } = await import('../../libs/shared/src/config/env.schema.js');
const { phpJsonEncode } = await import('../../libs/shared/src/php/json.js');
const { BoldRepositorio } = await import('../../libs/domain/src/pagos/bold.repositorio.js');
const { BoldCliente } = await import('../../libs/domain/src/pagos/bold.cliente.js');
const { BoldService } = await import('../../libs/domain/src/pagos/bold.service.js');

const env = process.env;
if (!env.LEGACY_DB_NAME?.includes('prueba')) throw new Error('Solo contra una copia.');
const [metodo = 'estado', json = '{}'] = process.argv.slice(2);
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
const valores = validarEnv(process.env) as unknown as Record<string, unknown>;
const config = new AppConfig({ get: (k: string) => valores[k] } as never);
// Sin llamadas reales: cualquier intento de hablar con Bold o el WSS falla la prueba.
const cliente = new BoldCliente();
cliente.llamar = () => Promise.reject(new Error('No se debe llamar a Bold en esta prueba'));
cliente.emitirWss = () => Promise.reject(new Error('No se debe avisar por WSS en esta prueba'));
const bold = new BoldService(
  new BoldRepositorio(new ConsultasPdoLegado(pool as never)),
  cliente,
  new TransaccionesLegado(db, pool as never),
  { usuarioPorApiKey: () => Promise.resolve(null) } as never,
  config,
  new Reloj(),
);
const r =
  metodo === 'qr'
    ? (bold.validar(entrada) ?? (await bold.crearQr(entrada, 1)))
    : metodo === 'datafono'
      ? (bold.validar(entrada) ?? (await bold.cobrarDatafono(entrada, 1)))
      : metodo === 'estado'
        ? await bold.estado(String(entrada.referencia))
        : await bold.webhook(String(entrada.cuerpo), entrada.firma);
console.log(phpJsonEncode({ _status: r.status, _cuerpo: r.cuerpo }));
await pool.end();
