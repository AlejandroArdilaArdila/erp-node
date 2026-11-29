/**
 * Respuesta de erp-node para customers/clients, contra la base del tenant, para
 * compararla con la de apipos (sql/diagnostico/comparar-clientes-apipos.php) sobre los mismos datos:
 *
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-clientes-erp.mts '{"orderBy":"nom"}' > erp.json
 *
 * Arma ClientesService con sus repositorios a mano (tsx no emite la metadata de
 * decoradores que necesita la inyección de Nest). Usa la misma configuración de
 * conexión que erp-node. Igual que el endpoint, puede ejecutar
 * sp_pos_actualizar_puntos_fidelizacion(0).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConstantesRepositorio } = await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } = await import('../../libs/domain/src/configuracion/constantes.service.js');
const { DiccionariosRepositorio } = await import('../../libs/domain/src/configuracion/diccionarios.repositorio.js');
const { DiccionariosService } = await import('../../libs/domain/src/configuracion/diccionarios.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { ClientesRepositorio } = await import('../../libs/domain/src/terceros/clientes.repositorio.js');
const { ClientesService } = await import('../../libs/domain/src/terceros/clientes.service.js');

const env = process.env;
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
const servicio = new ClientesService(
  new ClientesRepositorio(db),
  new ConstantesService(new ConstantesRepositorio(db)),
  new DiccionariosService(new DiccionariosRepositorio(db)),
  new Reloj(),
);
try {
  const entrada = JSON.parse(process.argv[2] ?? '{}') as Record<string, unknown>;
  process.stdout.write(`${JSON.stringify(await servicio.listar(entrada))}\n`);
} finally {
  await pool.end();
}
