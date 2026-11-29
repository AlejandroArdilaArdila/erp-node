/**
 * Respuesta de erp-node para los endpoints de clientes, contra la base del
 * tenant, para compararla con la de apipos (comparar-clientes-apipos.php):
 *
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-clientes-erp.mts listar '{"orderBy":"nom"}' > erp.json
 *
 * Mismos métodos que el script de apipos. Arma los servicios con sus
 * repositorios a mano (tsx no emite la metadata de decoradores que necesita la
 * inyección de Nest) y usa la misma configuración de conexión que erp-node. Las
 * variables LEGACY_DB_* del entorno tienen prioridad sobre las del archivo.
 * Una HttpException se imprime como {"_status": código, "_cuerpo": …}.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { HttpException } = await import('@nestjs/common');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { DiccionariosRepositorio } =
  await import('../../libs/domain/src/configuracion/diccionarios.repositorio.js');
const { DiccionariosService } =
  await import('../../libs/domain/src/configuracion/diccionarios.service.js');
const { CarteraRepositorio } =
  await import('../../libs/domain/src/facturacion/cartera.repositorio.js');
const { CarteraService } = await import('../../libs/domain/src/facturacion/cartera.service.js');
const { ProductosRepositorio } =
  await import('../../libs/domain/src/productos/productos.repositorio.js');
const { ProductosService } = await import('../../libs/domain/src/productos/productos.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { ClientesRepositorio } =
  await import('../../libs/domain/src/terceros/clientes.repositorio.js');
const { ClientesService } = await import('../../libs/domain/src/terceros/clientes.service.js');
const { CarteraClientesService } =
  await import('../../libs/domain/src/terceros/cartera-clientes.service.js');
const { RegistroClientesService } =
  await import('../../libs/domain/src/terceros/registro-clientes.service.js');
const { PuntosRepositorio } = await import('../../libs/domain/src/terceros/puntos.repositorio.js');
const { PuntosService } = await import('../../libs/domain/src/terceros/puntos.service.js');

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
const reloj = new Reloj();
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const diccionarios = new DiccionariosService(new DiccionariosRepositorio(db));
const clientes = new ClientesRepositorio(db);
const transacciones = new TransaccionesLegado(db, pool as never);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };

const [metodo = 'listar', json = '{}'] = process.argv.slice(2);
const entrada = JSON.parse(json) as Record<string, unknown>;
try {
  const resultado = await (
    {
      listar: () => new ClientesService(clientes, constantes, diccionarios, reloj).listar(entrada),
      pendientes: () =>
        new CarteraClientesService(
          clientes,
          new CarteraService(new CarteraRepositorio(db)),
          diccionarios,
          reloj,
        ).pendientes(entrada),
      productoPuntos: () =>
        new ProductosService(new ProductosRepositorio(db), constantes).productoPuntos(entrada),
      guardar: () =>
        new RegistroClientesService(
          clientes,
          constantes,
          diccionarios,
          transacciones,
          reloj,
        ).guardar(entrada, admin),
      redimir: () =>
        new PuntosService(new PuntosRepositorio(db), transacciones, reloj).redimir(entrada, admin),
    } as Record<string, () => Promise<unknown>>
  )[metodo]();
  process.stdout.write(`${JSON.stringify(resultado)}\n`);
} catch (error) {
  if (!(error instanceof HttpException)) throw error;
  process.stdout.write(
    `${JSON.stringify({ _status: error.getStatus(), _cuerpo: error.getResponse() })}\n`,
  );
} finally {
  await pool.end();
}
