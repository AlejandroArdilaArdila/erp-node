/**
 * Respuesta de erp-node para el detalle y el listado de facturas del POS, para
 * compararla con la de apipos (comparar-facturas-apipos.php):
 *
 *   ENV_FILE=tenants/mercaboy.env npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/comparar-facturas-erp.mts datos '{"id":3643}'
 *
 * Arma los servicios a mano (tsx no emite la metadata de decoradores de Nest).
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { HttpException } = await import('@nestjs/common');
const { drizzle } = await import('drizzle-orm/mysql2');
const { createPool } = await import('mysql2/promise');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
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
const { PuntosRepositorio } = await import('../../libs/domain/src/terceros/puntos.repositorio.js');
const { PuntosService } = await import('../../libs/domain/src/terceros/puntos.service.js');
const { ProductosRepositorio } =
  await import('../../libs/domain/src/productos/productos.repositorio.js');
const { ProductosService } = await import('../../libs/domain/src/productos/productos.service.js');
const { FacturasPosRepositorio } =
  await import('../../libs/domain/src/facturacion/facturas-pos.repositorio.js');
const { DetalleFacturaRepositorio } =
  await import('../../libs/domain/src/facturacion/detalle-factura.repositorio.js');
const { DetalleFacturaService } =
  await import('../../libs/domain/src/facturacion/detalle-factura.service.js');
const { NotasCreditoService } =
  await import('../../libs/domain/src/facturacion/notas-credito.service.js');
const { ConsultasPdoLegado } = await import('../../libs/database/src/legacy/consultas-pdo.js');
const { ListadoFacturasRepositorio } =
  await import('../../libs/domain/src/facturacion/listado-facturas.repositorio.js');
const { ListadoFacturasService } =
  await import('../../libs/domain/src/facturacion/listado-facturas.service.js');
const { AperturasRepositorio } = await import('../../libs/domain/src/pos/aperturas.repositorio.js');

const [metodo = 'datos', json = '{}'] = process.argv.slice(2);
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
const reloj = new Reloj();
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const terceros = new TercerosService(new TercerosRepositorio(db));
const puntos = new PuntosService(
  new PuntosRepositorio(db),
  new TransaccionesLegado(db, pool as never),
  reloj,
);
const productos = new ProductosService(new ProductosRepositorio(db), constantes);
const fuentes = {
  clientes: (ids: number[]) => terceros.basicosPorIds(ids),
  puntos: (c: number, f: number) => puntos.deFactura(c, f),
  productos: (ids: number[]) => productos.paraFactura(ids),
  constantes: (n: string[]) => constantes.valores(n),
};
const detalle = new DetalleFacturaService(
  new DetalleFacturaRepositorio(db),
  new FacturasPosRepositorio(db),
);
const aperturas = new AperturasRepositorio(db);
const fuentesListado = {
  clientes: (ids: number[]) => terceros.basicosPorIds(ids),
  productos: (ids: number[]) => productos.basicosPorIds(ids),
  productosQueContienen: (t: string) => productos.idsQueContienen(t),
  aperturas: (f: { refLocal?: string; abiertas?: boolean }) => aperturas.ids(f),
  refLocalesDeAperturas: (ids: number[]) => aperturas.refLocalesPorIds([...new Set(ids)]),
};
const listado = new ListadoFacturasService(
  new ListadoFacturasRepositorio(db),
  new FacturasPosRepositorio(db),
  reloj,
);
let resultado: unknown;
try {
  if (metodo === 'cancelar' && !env.LEGACY_DB_NAME?.includes('prueba')) {
    throw new Error('cancelar crea una nota crédito: solo contra una copia.');
  }
  resultado =
    metodo === 'datos'
      ? await detalle.datosFactura(Number(entrada.id), fuentes)
      : metodo === 'listar'
        ? await listado.listar(entrada, { id: 1, admin: true }, fuentesListado)
        : metodo === 'cancelar'
          ? await new NotasCreditoService(new ConsultasPdoLegado(pool as never), detalle).crear(
              entrada,
              1,
              fuentes,
            )
          : await detalle.detalle(entrada, fuentes);
} catch (e) {
  if (!(e instanceof HttpException)) throw e;
  resultado = { _status: e.getStatus(), _cuerpo: e.getResponse() };
}
console.log(phpJsonEncode(resultado));
await pool.end();
