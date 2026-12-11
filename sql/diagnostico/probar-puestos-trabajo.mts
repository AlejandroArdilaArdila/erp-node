/**
 * Prueba de SOLO LECTURA de los puestos de trabajo de la aplicación web (área Product Manager,
 * fase 3): listado, ficha de cada puesto, opciones del formulario (grupos, recursos y la siguiente
 * ref) y los usos que impedirían eliminarlo. La sesión MySQL queda en READ ONLY (cualquier
 * escritura fallaría en el servidor); no llama crear, editar, estado ni eliminar.
 *
 *   DBH=… DBU=… MYSQL_PWD=… npx tsx --tsconfig tsconfig.json \
 *     sql/diagnostico/probar-puestos-trabajo.mts mercavil031126
 *
 * Resultado en mercavil031126 (2026-12-10): 1 puesto, WKSTATION-0001 "PRUEBA", HUMAN, 1 operario,
 * sin tarifas, activo, con el grupo SUPERVISORES y sin recursos; sin usos (se podría eliminar);
 * siguiente ref WKSTATION-0002.
 */
const base = process.argv[2];
if (!base) throw new Error('Uso: probar-puestos-trabajo.mts <base>');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const { PuestosTrabajoRepositorio } =
  await import('../../libs/domain/src/fabricacion/puestos-trabajo.repositorio.js');
const { PuestosTrabajoService } =
  await import('../../libs/domain/src/fabricacion/puestos-trabajo.service.js');
const { GruposPermisosRepositorio } =
  await import('../../libs/domain/src/auth/grupos-permisos.repositorio.js');
const { GruposPermisosService } =
  await import('../../libs/domain/src/auth/grupos-permisos.service.js');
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
const repositorio = new PuestosTrabajoRepositorio(db);
// Solo lectura: sin transacciones ni reloj (crear/editar/eliminar no se llaman).
const servicio = new PuestosTrabajoService(
  repositorio,
  new GruposPermisosService(
    new GruposPermisosRepositorio(db),
    {} as never,
    {} as never,
    {} as never,
  ),
  new ConstantesService(new ConstantesRepositorio(db), {} as never),
  {} as never,
  {} as never,
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const t0 = Date.now();
const listado = await servicio.consultar(1, { cantidad: 50 });
console.log('listado: total', listado.total, 'ms', Date.now() - t0);
console.log(JSON.stringify(listado.filas, null, 1));
const filtrado = await servicio.consultar(1, {
  filtros: [
    { campo: 'tipo', operador: 'igual', valores: ['HUMAN', 'BOTH'] },
    { campo: 'grupos', operador: 'contiene', valores: ['super'] },
    { campo: 'estado', operador: 'igual', valores: ['1'] },
  ],
  orden: { campo: 'tarifaOperario', descendente: true },
});
console.log('filtrado (humano o ambos, grupo contiene "super", activos): total', filtrado.total);
for (const f of listado.filas) {
  console.log(`\nficha ${f.ref}:`, JSON.stringify(await servicio.ficha(1, f.id), null, 1));
  console.log('usos:', JSON.stringify(await repositorio.usos(repositorio.ejecutorLectura(), f.id)));
}
const opciones = await servicio.opciones(actor);
console.log(
  `\nopciones: ${opciones.grupos.length} grupos, ${opciones.recursos.length} recursos, siguiente ref ${opciones.siguienteRef}`,
);
await pool.end();
