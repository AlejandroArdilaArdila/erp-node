/**
 * Respuesta de erp-node para ordenventa/crear, preorden/crear y
 * pedidos/erp/validar-masivo (usuario 1, administrador). ESCRIBE: solo contra
 * una copia (salvo validar).
 *
 *   ENV_FILE=tenants/mercaboy.env LEGACY_DB_NAME=mercaboy_prueba_pb npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-pedidos-erp.mts orden '{"customerId":2,...}'
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { HttpException } = await import('@nestjs/common');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { phpJsonEncode } = await import('../../libs/shared/src/php/json.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { TercerosRepositorio } =
  await import('../../libs/domain/src/terceros/terceros.repositorio.js');
const { TercerosService } = await import('../../libs/domain/src/terceros/terceros.module.js');
const { ProductosRepositorio } =
  await import('../../libs/domain/src/productos/productos.repositorio.js');
const { ProductosService } = await import('../../libs/domain/src/productos/productos.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
const { CotizacionesRepositorio } =
  await import('../../libs/domain/src/facturacion/cotizaciones.repositorio.js');
const { CotizacionesService } =
  await import('../../libs/domain/src/facturacion/cotizaciones.service.js');
const { PedidosRepositorio } = await import('../../libs/domain/src/pedidos/pedidos.repositorio.js');
const { PedidosService } = await import('../../libs/domain/src/pedidos/pedidos.service.js');

const env = process.env;
const [metodo = 'validar', json = '{}'] = process.argv.slice(2);
if (metodo !== 'validar' && !env.LEGACY_DB_NAME?.includes('prueba')) {
  throw new Error('Escribe: solo contra una copia.');
}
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
const consultas = new ConsultasPdoLegado(pool as never);
const transacciones = new TransaccionesLegado(db, pool as never);
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const terceros = new TercerosService(new TercerosRepositorio(db));
const productos = new ProductosService(new ProductosRepositorio(db), constantes);
const directorio = new DirectorioUsuariosService(new UsuariosRepositorio(db, consultas));
const fuentes = {
  usuarios: (ids: number[]) => directorio.nombresPorIds(ids),
  clientes: (ids: number[]) => terceros.basicosPorIds(ids),
  productos: (ids: number[]) => productos.basicosPorIds(ids),
  preciosVigentes: (ids: number[]) => productos.preciosVigentes(ids),
};
const pedidos = new PedidosService(
  new PedidosRepositorio(consultas),
  terceros,
  productos,
  constantes,
  transacciones,
  new Reloj(),
);
const usuario = { id: 1, admin: true };
let resultado: unknown;
try {
  resultado =
    metodo === 'orden'
      ? await pedidos.crearOrdenVenta(entrada, usuario)
      : metodo === 'preorden'
        ? await pedidos.crearPreorden(entrada, usuario)
        : await new CotizacionesService(
            new CotizacionesRepositorio(db, consultas),
            transacciones,
          ).validarPedidosMasivo(entrada, fuentes);
} catch (e) {
  if (!(e instanceof HttpException)) throw e;
  resultado = { _status: e.getStatus(), _cuerpo: e.getResponse() };
}
console.log(phpJsonEncode(resultado));
await pool.end();
