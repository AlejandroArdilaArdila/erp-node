/**
 * Excel por proveedor de Compras sugeridas (etapa 3d), SOLO LECTURA sobre mercaboy: genera el libro
 * de los 3 proveedores con más productos (semanal) y lo guarda en la ruta del primer argumento, para
 * revisarlo con PhpSpreadsheet (php/leer-excel-sugeridas.php). No escribe en la base.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-excel-sugeridas.mts /ruta/salida.xlsx
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { writeFileSync } = await import('node:fs');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { ComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/compras-sugeridas.repositorio.js');
const { ComprasSugeridasService } =
  await import('../../libs/domain/src/compras/compras-sugeridas.service.js');
const { ExcelComprasSugeridasService } =
  await import('../../libs/domain/src/compras/excel-compras-sugeridas.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: 'mercaboy',
  dateStrings: true,
  timezone: 'local',
});
try {
  // Solo lectura: la sesión no puede escribir.
  await pool.query('SET SESSION TRANSACTION READ ONLY');
  const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
  const constantes = new ConstantesService(new ConstantesRepositorio(db), {
    dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
  } as never);
  const almacenes = new AlmacenesService(new AlmacenesRepositorio(db));
  const repo = new ComprasSugeridasRepositorio(db);
  const sugeridas = new ComprasSugeridasService(
    repo,
    constantes,
    new AlcanceComprasService(constantes, almacenes),
    almacenes,
    new Reloj(),
  );
  const excel = new ExcelComprasSugeridasService(sugeridas, repo, new Reloj());
  const [provs] = (await pool.query(
    'SELECT fk_soc AS id FROM llx_product_fournisseur_price GROUP BY fk_soc ORDER BY COUNT(*) DESC LIMIT 3',
  )) as unknown as [Array<{ id: number }>];
  const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
  const a = await excel.generar(
    admin,
    { proveedores: provs.map((p) => Number(p.id)), parametros: { periodo: 'week' } },
    () => true,
  );
  writeFileSync(process.argv[2]!, a.contenido);
  console.log(
    `${a.nombre}: ${a.contenido.length} bytes, proveedores ${provs.map((p) => p.id).join(', ')}`,
  );
} finally {
  await pool.end();
}
