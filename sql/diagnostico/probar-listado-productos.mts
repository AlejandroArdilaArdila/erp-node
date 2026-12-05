/**
 * Prueba de SOLO LECTURA del listado de productos de la aplicación web contra la base de .env:
 * filtros por categoría, precio y estado, y tiempo de respuesta.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-listado-productos.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const { ListadoProductosRepositorio } =
  await import('../../libs/domain/src/productos/listado-productos.repositorio.js');
const { validarConsulta } = await import('../../libs/database/src/grilla/consulta-grilla.js');
const { CAMPOS_PRODUCTO } =
  await import('../../libs/domain/src/productos/listado-productos.repositorio.js');
const env = process.env;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const repo = new ListadoProductosRepositorio(
  drizzle({ client: pool, schema: esquema, mode: 'default' }) as never,
);
const t0 = Date.now();
const r = await repo.consultar(
  validarConsulta(CAMPOS_PRODUCTO, {
    cantidad: 3,
    orden: { campo: 'categorias', descendente: false },
    filtros: [
      { campo: 'categorias', operador: 'contiene', valores: ['a'] },
      { campo: 'publicado', operador: 'igual', valores: ['1'] },
      { campo: 'precioVenta', operador: 'mayor', valores: [1000] },
      { campo: 'enVenta', operador: 'igual', valores: ['1'] },
    ],
  }),
  1,
);
console.log('total', r.total, 'ms', Date.now() - t0);
console.log(JSON.stringify(r.filas[0], null, 1));
const t1 = Date.now();
const r2 = await repo.consultar(validarConsulta(CAMPOS_PRODUCTO, { cantidad: 50 }), 1);
console.log('sin filtros total', r2.total, 'ms', Date.now() - t1);
await pool.end();
