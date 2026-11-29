/**
 * Respuesta de erp-node para las rutas de productos del POS, para compararla
 * con la de apipos (comparar-productos-apipos.php). Host: localhost; usuario 1.
 *
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-productos-erp.mts buscar '{"byRefODesc":"kiwi"}'
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { HttpException } = await import('@nestjs/common');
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
const { CatalogoPosRepositorio } =
  await import('../../libs/domain/src/productos/catalogo-pos.repositorio.js');
const { CatalogoPosService } =
  await import('../../libs/domain/src/productos/catalogo-pos.service.js');
const { PromocionesRepositorio } =
  await import('../../libs/domain/src/productos/promociones.repositorio.js');
const { PromocionesService } =
  await import('../../libs/domain/src/productos/promociones.service.js');
const { RegistroProductosRepositorio } =
  await import('../../libs/domain/src/productos/registro-productos.repositorio.js');
const { RegistroProductosService, contabilizadorHttp } =
  await import('../../libs/domain/src/productos/registro-productos.service.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { Logger } = await import('@nestjs/common');

const [metodo = 'buscar', json = '{}'] = process.argv.slice(2);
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
const promociones = new PromocionesService(promosRepo, new Reloj());
const catalogo = new CatalogoPosService(
  new CatalogoPosRepositorio(consultas),
  promociones,
  promosRepo,
  constantes,
);
const registro = new RegistroProductosService(
  new RegistroProductosRepositorio(consultas),
  new CatalogoPosRepositorio(consultas),
  catalogo,
  constantes,
  new TransaccionesLegado(db, pool as never),
  new Reloj(),
);
let resultado: unknown;
try {
  resultado =
    metodo === 'buscar'
      ? await catalogo.buscar(entrada, 'localhost')
      : metodo === 'promo'
        ? await catalogo.porPromocion(Number(entrada.idPromo ?? 0), entrada, 1, 'localhost')
        : metodo === 'especiales'
          ? await promociones.especiales(Number(entrada.idPromo ?? 0))
          : metodo === 'guardar'
            ? await (async () => {
                if (!env.LEGACY_DB_NAME?.includes('prueba'))
                  throw new Error('guardar escribe: solo en una copia.');
                // Puerto cerrado: el movimiento queda pendiente (nunca contabiliza en el ERP real).
                return registro.guardar(
                  entrada,
                  1,
                  contabilizadorHttp('http://127.0.0.1:9', '', new Logger('x')),
                );
              })()
            : await catalogo.validar(entrada);
} catch (e) {
  if (!(e instanceof HttpException)) throw e;
  resultado = { _status: e.getStatus(), _cuerpo: e.getResponse() };
}
console.log(phpJsonEncode(resultado));
await pool.end();
