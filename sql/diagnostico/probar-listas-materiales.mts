/**
 * Prueba de SOLO LECTURA de las listas de materiales de la aplicación web (área Product Manager,
 * fase 2a): listado y ficha con costo de cada lista. La sesión MySQL queda en READ ONLY (cualquier
 * escritura fallaría en el servidor).
 *
 *   DBH=… DBU=… MYSQL_PWD=… npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/probar-listas-materiales.mts mercavil031126
 *
 * Resultado en mercavil031126 (2026-12-10): 2 listas; las dos apuntan al producto 20 (no existe) y
 * sus líneas a los productos 14 y 15 (no existen): salen con existeProducto = false y costo 4260
 * (el producto 3 a precio de costo; los inexistentes sin costo), igual que el ERP clásico.
 */
const base = process.argv[2];
if (!base) throw new Error('Uso: probar-listas-materiales.mts <base>');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const { ListasMaterialesRepositorio } =
  await import('../../libs/domain/src/fabricacion/listas-materiales.repositorio.js');
const { ListasMaterialesService } =
  await import('../../libs/domain/src/fabricacion/listas-materiales.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const env = process.env;
const pool = createPool({
  host: env.DBH,
  user: env.DBU,
  password: env.MYSQL_PWD,
  database: base,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  connectionLimit: 1,
});
await pool.query('SET SESSION TRANSACTION READ ONLY');
const [[ro]] = (await pool.query('SELECT @@SESSION.transaction_read_only AS ro')) as unknown as [
  Array<{ ro: number }>,
];
if (Number(ro.ro) !== 1) throw new Error('La sesión no quedó en solo lectura');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const servicio = new ListasMaterialesService(
  new ListasMaterialesRepositorio(db),
  new ConstantesService(new ConstantesRepositorio(db), {} as never),
);
const t0 = Date.now();
const listado = await servicio.consultar(1, { cantidad: 50 });
console.log('listado: total', listado.total, 'ms', Date.now() - t0);
console.log(JSON.stringify(listado.filas, null, 1));
const filtrado = await servicio.consultar(1, {
  filtros: [
    { campo: 'estado', operador: 'igual', valores: ['1'] },
    { campo: 'producto', operador: 'contiene', valores: ['x'] },
  ],
  orden: { campo: 'lineas', descendente: true },
});
console.log('filtrado (validadas, producto contiene x): total', filtrado.total);
for (const f of listado.filas) {
  const ficha = await servicio.ficha(1, f.id);
  console.log(
    `\n${ficha.ref} (${ficha.etiqueta}) producto ${ficha.idProducto} existe=${ficha.existeProducto}`,
    `costo total ${ficha.costo.total} unitario ${ficha.costo.unitario}`,
    `(decimales ${ficha.costo.decimalesTotal}/${ficha.costo.decimalesUnitario}, puestos ${ficha.costo.puestosActivos})`,
  );
  for (const l of [...ficha.productos, ...ficha.servicios]) {
    console.log(
      `  ${l.posicion}. ${l.refProducto ?? `#${l.idProducto} (no encontrado)`} × ${l.cantidad}`,
      `costo ${l.costoUnitario} (${l.origenCosto}) total ${l.costoTotal}`,
      l.avisos.join(','),
    );
  }
}
await pool.end();
