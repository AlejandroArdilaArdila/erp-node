/**
 * Respuesta de erp-node para los endpoints de cotizaciones, contra la base del
 * tenant, para compararla con la de apipos (comparar-cotizaciones-apipos.php):
 *
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-cotizaciones-erp.mts listar '{}'
 *
 * Mismos métodos que el script de apipos. Arma los servicios a mano (tsx no
 * emite la metadata de decoradores de Nest). Las variables LEGACY_DB_* del
 * entorno tienen prioridad sobre las del archivo. Una HttpException se imprime
 * como {"_status": código, "_cuerpo": …}.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { HttpException } = await import('@nestjs/common');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { UsuariosRepositorio } = await import('../../libs/domain/src/auth/usuarios.repositorio.js');
const { DirectorioUsuariosService } =
  await import('../../libs/domain/src/auth/directorio-usuarios.service.js');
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
const { CotizacionesRepositorio } =
  await import('../../libs/domain/src/facturacion/cotizaciones.repositorio.js');
const { CotizacionesService } =
  await import('../../libs/domain/src/facturacion/cotizaciones.service.js');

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
const directorio = new DirectorioUsuariosService(new UsuariosRepositorio(db));
const terceros = new TercerosService(new TercerosRepositorio(db));
const productos = new ProductosService(
  new ProductosRepositorio(db),
  new ConstantesService(new ConstantesRepositorio(db)),
);
const fuentes = {
  usuarios: (ids: number[]) => directorio.nombresPorIds(ids),
  clientes: (ids: number[]) => terceros.basicosPorIds(ids),
  productos: (ids: number[]) => productos.basicosPorIds(ids),
  preciosVigentes: (ids: number[]) => productos.preciosVigentes(ids),
};
const servicio = new CotizacionesService(
  new CotizacionesRepositorio(db, new ConsultasPdoLegado(pool as never)),
  new TransaccionesLegado(db, pool as never),
);
const admin = { id: 1, admin: true };

const [metodo = 'listar', json = '{}'] = process.argv.slice(2);
const e = JSON.parse(json) as Record<string, unknown>;
try {
  const resultado = await (
    {
      listar: () => servicio.listar(e, fuentes),
      detalle: () => servicio.detalle(e, fuentes),
      refPorRefLocal: () => servicio.refPorRefLocal(e),
      validarEstado: () => servicio.validarEstado(e, fuentes),
      auditoria: () => servicio.auditoria(e),
      bloquear: () => servicio.bloquear(e, admin, fuentes),
      encabezado: () => servicio.actualizarEncabezado(e, admin, fuentes),
      eliminarItem: () => servicio.eliminarItem(e, admin),
      eliminarFactura: () => servicio.eliminarFactura(e),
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
