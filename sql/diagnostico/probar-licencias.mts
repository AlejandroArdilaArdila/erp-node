/**
 * Estado de licencias con erp-node (comparar con ConfiguracionService::licencias de apipos):
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-licencias.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { FiscalRepositorio } =
  await import('../../libs/domain/src/configuracion/fiscal.repositorio.js');
const { FiscalService } = await import('../../libs/domain/src/configuracion/fiscal.service.js');
const env = process.env;
const pool = createPool({
  host: env.LEGACY_DB_HOST,
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  dateStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const r = await new FiscalService(
  new FiscalRepositorio(db),
  new ConstantesService(new ConstantesRepositorio(db)),
  new Reloj(),
).licencias();
console.log(r.status, JSON.stringify(r.cuerpo));
await pool.end();
