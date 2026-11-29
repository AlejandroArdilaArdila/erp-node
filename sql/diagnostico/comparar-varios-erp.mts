/**
 * Respuesta de erp-node para productos/clientes y actividadesEconomicasIca
 * (comparar con comparar-varios-apipos.php):
 *
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-varios-erp.mts clientes '{"idcliente":2}'
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { phpJsonEncode } = await import('../../libs/shared/src/php/json.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { FiscalRepositorio } =
  await import('../../libs/domain/src/configuracion/fiscal.repositorio.js');
const { FiscalService } = await import('../../libs/domain/src/configuracion/fiscal.service.js');
const { TercerosRepositorio } =
  await import('../../libs/domain/src/terceros/terceros.repositorio.js');
const { TercerosService } = await import('../../libs/domain/src/terceros/terceros.module.js');
const { CatalogoPosRepositorio } =
  await import('../../libs/domain/src/productos/catalogo-pos.repositorio.js');
const { CatalogoPosService } =
  await import('../../libs/domain/src/productos/catalogo-pos.service.js');
const { PromocionesRepositorio } =
  await import('../../libs/domain/src/productos/promociones.repositorio.js');
const { PromocionesService } =
  await import('../../libs/domain/src/productos/promociones.service.js');
const { ProductosClienteRepositorio } =
  await import('../../libs/domain/src/productos/productos-cliente.repositorio.js');
const { ProductosClienteService } =
  await import('../../libs/domain/src/productos/productos-cliente.service.js');

const [metodo = 'clientes', json = '{}'] = process.argv.slice(2);
const entrada = JSON.parse(json) as Record<string, unknown>;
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
const consultas = new ConsultasPdoLegado(pool as never);
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const promosRepo = new PromocionesRepositorio(consultas);
const catalogo = new CatalogoPosService(
  new CatalogoPosRepositorio(consultas),
  new PromocionesService(promosRepo, new Reloj()),
  promosRepo,
  constantes,
);
let resultado: unknown;
try {
  resultado =
    metodo === 'clientes'
      ? await new ProductosClienteService(
          new ProductosClienteRepositorio(db),
          new TercerosService(new TercerosRepositorio(db)),
          catalogo,
        ).listar(entrada)
      : await new FiscalService(
          new FiscalRepositorio(db),
          constantes,
          new Reloj(),
        ).actividadesIca();
} catch (e) {
  resultado = { _status: 500, _cuerpo: { error: (e as Error).name } };
}
console.log(phpJsonEncode(resultado));
await pool.end();
