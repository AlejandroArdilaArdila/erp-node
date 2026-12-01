/**
 * Datos de los widgets del tablero de inicio (GET /api/web/tablero/:clave) contra la base del
 * tenant, como los vería un administrador. Solo lectura:
 *
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/tablero-erp.mts [clave] [periodo]
 *
 * Sin clave, imprime todos los widgets y el tiempo de cada uno. Arma el servicio a mano (tsx no
 * emite la metadata de decoradores que necesita la inyección de Nest).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { TableroRepositorio } =
  await import('../../libs/domain/src/informes/tablero/tablero.repositorio.js');
const { TableroService, CLAVES_WIDGET } =
  await import('../../libs/domain/src/informes/tablero/tablero.service.js');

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
const servicio = new TableroService(new TableroRepositorio(db), {} as never, new Reloj(), {
  leer: async () => null,
} as never);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };

const [clave, periodo] = process.argv.slice(2);
try {
  for (const c of clave ? [clave] : CLAVES_WIDGET) {
    const inicio = performance.now();
    const datos = await servicio.datos(admin, c, periodo);
    const ms = Math.round(performance.now() - inicio);
    process.stdout.write(`\n=== ${c} (${ms} ms)\n${JSON.stringify(datos, null, 2)}\n`);
  }
} finally {
  await pool.end();
}
