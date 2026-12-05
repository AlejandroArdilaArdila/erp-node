/**
 * Respuesta de erp-node para la toma física (usuario 1, administrador), para
 * compararla con apipos (comparar-tomafisica-apipos.php). ESCRIBE: solo
 * contra una copia.
 *
 *   ENV_FILE=tenants/mercaboy.env LEGACY_DB_NAME=mercaboy_prueba_tfb npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-tomafisica-erp.mts guardar '{"idproducto":8991,"idalmacen":2,"tomafisica":"3,5"}'
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { phpJsonEncode } = await import('../../libs/shared/src/php/json.js');
const { MovimientosStockRepositorio } =
  await import('../../libs/domain/src/inventario/movimientos-stock.repositorio.js');
const { MovimientosStockService } =
  await import('../../libs/domain/src/inventario/movimientos-stock.service.js');
const { TomaFisicaRepositorio } =
  await import('../../libs/domain/src/inventario/toma-fisica.repositorio.js');
const { TomaFisicaService } =
  await import('../../libs/domain/src/inventario/toma-fisica.service.js');

const env = process.env;
if (!env.LEGACY_DB_NAME?.includes('prueba')) throw new Error('Solo contra una copia.');
const [metodo = 'activa', json = '{}'] = process.argv.slice(2);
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
const servicio = new TomaFisicaService(
  new TomaFisicaRepositorio(new ConsultasPdoLegado(pool as never)),
  new MovimientosStockService(new MovimientosStockRepositorio()),
  new TransaccionesLegado(db, pool as never),
  new Reloj(),
);
const usuario = { id: 1, login: 'Integros365', admin: true };
const permiso = async () => true;
const resultado =
  metodo === 'guardar'
    ? await servicio.guardarLinea(entrada, usuario, permiso)
    : metodo === 'activa'
      ? await servicio.tomasActivas(1)
      : metodo === 'catalogo'
        ? await servicio.catalogo(entrada, usuario, permiso)
        : metodo === 'inicializar'
          ? await servicio.inicializar(entrada, usuario, permiso)
          : metodo === 'cerrar'
            ? await servicio.cerrar(entrada, usuario, permiso)
            : await (async () => {
                const r = await servicio.pdf(Number(entrada.idtoma ?? 0), permiso);
                return r.success ? { success: true, filename: r.archivo } : r;
              })();
console.log(phpJsonEncode(resultado));
await pool.end();
