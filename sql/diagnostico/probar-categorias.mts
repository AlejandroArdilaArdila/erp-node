/**
 * Prueba de Categorías de la aplicación web (CategoriasWebService) sobre una COPIA de mercaboy, con
 * un usuario MySQL que tiene SELECT, los permisos que erp_node tiene hoy en mercaboy y los de los
 * scripts de terceros, productos y categorías (así también se prueban los GRANT). Comprueba:
 *  1. Tipos y árbol: totales iguales a los de la base.
 *  2. Elementos y candidatos de los 7 tipos (SQL de cada tabla de vínculo).
 *  3. Crear (auditoría), nombre repetido → 409, mover dentro de una descendiente → 400.
 *  4. Agregar y quitar productos: vínculos, auditoría por elemento y cola de la tienda solo para
 *     los que van a la tienda.
 *  5. Renombrar reenvía a la tienda los productos del subárbol.
 *  6. Eliminar: con elementos → 409; vacía → sus subcategorías pasan al padre.
 *  7. Agregar y quitar en cada uno de los otros tipos (GRANT de cada tabla de vínculo).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-categorias.mts
 *
 * Usa las credenciales de .env y deja la copia mercaboy_prueba_categorias para revisarla.
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { randomBytes } = await import('node:crypto');
const { readFileSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { FichaProductoRepositorio } =
  await import('../../libs/domain/src/productos/ficha-producto.repositorio.js');
const { FichaProductoService } =
  await import('../../libs/domain/src/productos/ficha-producto.service.js');
const { CategoriasWebRepositorio } =
  await import('../../libs/domain/src/categorias/categorias-web.repositorio.js');
const { CategoriasWebService } =
  await import('../../libs/domain/src/categorias/categorias-web.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_categorias';
const USUARIO = 'erp_categorias_prueba';
const CLAVE = `Ct-${randomBytes(12).toString('base64url')}#9x`;
const SOCKET = '/var/lib/mysql/mysql.sock';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string, base?: string) =>
  execFileSync('mysql', [...mysqlArgs, ...(base ? [base] : []), '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copia y permisos
const volcado = join(tmpdir(), `categorias-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
mysql(
  `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);
// Código rápido (llx_categorie.codigo): el script dos veces, para probar que es idempotente.
for (let i = 0; i < 2; i++) {
  execFileSync(
    'sh',
    ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < sql/2026-12-04_categorias-codigo.sql`],
    {
      env: mysqlEnv,
    },
  );
}
const actuales = execFileSync(
  'mysql',
  [...mysqlArgs, '-N', '-e', "SHOW GRANTS FOR 'erp_node'@'127.0.0.1'"],
  { env: mysqlEnv },
)
  .toString()
  .split('\n')
  .filter((l) => l.includes('`mercaboy`.`'))
  .map((l) => l.trim());
const nuevos = [
  'sql/2026-12-01_ficha-terceros-web.sql',
  'sql/2026-12-01_ficha-productos-web.sql',
  'sql/2026-12-01_categorias-web.sql',
].flatMap((f) =>
  readFileSync(f, 'utf8')
    .split('\n')
    .filter((l) => l.startsWith('GRANT')),
);
const permisos = [...actuales, ...nuevos]
  .map((l) =>
    l
      .replace(/`mercaboy`/g, `\`${COPIA}\``)
      .replace(/TO [`']erp_node[`']@[`']127\.0\.0\.1[`'].*$/, `TO '${USUARIO}'@'localhost';`),
  )
  .join('\n');
mysql(
  `DROP USER IF EXISTS '${USUARIO}'@'localhost'; CREATE USER '${USUARIO}'@'localhost' IDENTIFIED BY '${CLAVE}';
   GRANT SELECT ON \`${COPIA}\`.* TO '${USUARIO}'@'localhost';
   ${permisos}`,
);

// ---------------------------------------------------------------- servicio con el usuario limitado
const pool = createPool({
  socketPath: SOCKET,
  user: USUARIO,
  password: CLAVE,
  database: COPIA,
  connectionLimit: 6,
  charset: 'utf8mb4',
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
});
const admin = createPool({
  socketPath: SOCKET,
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const transacciones = new TransaccionesLegado(db, pool as never);
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const productos = new FichaProductoService(
  new FichaProductoRepositorio(db),
  transacciones,
  constantes,
  { avisar: () => undefined } as never,
  new Reloj(),
);
const servicio = new CategoriasWebService(
  new CategoriasWebRepositorio(db),
  transacciones,
  constantes,
  productos,
  new Reloj(),
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;
const filas = async <T,>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await admin.query(sql, params))[0] as T[];
const uno = async <T,>(sql: string, params: unknown[] = []): Promise<T> =>
  (await filas<T>(sql, params))[0] as T;
let fallas = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
const error = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    const r = e as { getStatus?: () => number; getResponse?: () => { error?: string } };
    return { status: r.getStatus?.() ?? 0, error: r.getResponse?.().error ?? String(e) };
  }
};

// ---------------------------------------------------------------- 1. tipos y árbol
const tipos = await servicio.tipos(actor, todo);
revisar(
  'tipos: los 7 (módulos encendidos en mercaboy)',
  tipos.map((t) => t.clave).join() === 'producto,proveedor,cliente,contacto,cuenta,usuario,bodega',
  tipos.map((t) => t.clave),
);
const arbol = await servicio.arbol(actor, 'producto');
const base = await uno<{ c: number; v: number }>(
  `SELECT (SELECT COUNT(*) FROM llx_categorie WHERE type = 0) c,
          (SELECT COUNT(*) FROM llx_categorie_product) v`,
);
revisar(
  `árbol de productos: ${arbol.length} categorías y ${arbol.reduce((s, c) => s + c.total, 0)} vínculos`,
  arbol.length === Number(base.c) && arbol.reduce((s, c) => s + c.total, 0) === Number(base.v),
  base,
);

// ---------------------------------------------------------------- 2. elementos y candidatos por tipo
for (const t of tipos) {
  const [c] = await filas<{ rowid: number }>(
    'SELECT rowid FROM llx_categorie WHERE type = ? ORDER BY rowid LIMIT 1',
    [
      (
        {
          producto: 0,
          proveedor: 1,
          cliente: 2,
          contacto: 4,
          cuenta: 5,
          usuario: 7,
          bodega: 9,
        } as const
      )[t.clave],
    ],
  );
  if (!c) {
    console.log(`  (sin categorías de ${t.clave}: se prueba al crear una)`);
    continue;
  }
  const e = await servicio.elementos(actor, c.rowid, { buscar: 'a' }, todo);
  const k = await servicio.candidatos(actor, c.rowid, 'a', todo);
  revisar(`${t.clave}: elementos (${e.total}) y candidatos (${k.length}) responden`, true);
}

// ---------------------------------------------------------------- 3. crear, repetido, mover
const t0 = Date.now();
const nueva = await servicio.crear(
  actor,
  { tipo: 'producto', nombre: 'Prueba web', idPadre: 5, color: '#00AA11', descripcion: 'x' },
  todo,
);
const hija = await servicio.crear(
  actor,
  { tipo: 'producto', nombre: 'Hija web', idPadre: nueva.id },
  todo,
);
revisar(
  `crear: ruta Pasillos › Prueba web, color aa en minúscula (${Date.now() - t0} ms)`,
  hija.ruta.map((r) => r.nombre).join(' › ') === 'Pasillos › Prueba web' &&
    nueva.color === '00aa11',
  hija.ruta,
);
const audCrear = await uno<{ card: string; cambios: string }>(
  "SELECT card, cambios FROM llx_integros_auditoria_cambios WHERE modulo = 'categorias' AND fk_element = ? ORDER BY rowid LIMIT 1",
  [nueva.id],
);
revisar(
  'crear: auditoría con tipo, padre y color',
  audCrear?.card === '/categories/edit.php' &&
    audCrear.cambios.includes('Productos y servicios') &&
    audCrear.cambios.includes('#00aa11'),
  audCrear,
);
const rep = await error(
  servicio.crear(actor, { tipo: 'producto', nombre: 'prueba WEB', idPadre: 5 }, todo),
);
revisar(
  'nombre repetido en el mismo nivel (sin distinguir mayúsculas) → 409',
  rep?.status === 409,
  rep,
);
// ---------------------------------------------------------------- 3b. código rápido
const conCodigo = await servicio.crear(
  actor,
  { tipo: 'producto', nombre: 'Con código web', codigo: 'pw1' },
  todo,
);
revisar('código rápido: se guarda en mayúsculas', conCodigo.codigo === 'PW1', conCodigo);
const codRep = await error(
  servicio.crear(actor, { tipo: 'producto', nombre: 'Otra web', codigo: 'PW1' }, todo),
);
revisar('código rápido repetido en productos → 409', codRep?.status === 409, codRep);
const deProveedor = await servicio.crear(
  actor,
  { tipo: 'proveedor', nombre: 'Código proveedor web', codigo: 'PW1' },
  todo,
);
revisar('el mismo código en otro tipo sí se puede', deProveedor.codigo === 'PW1', deProveedor);
const sinCodigo = await servicio.actualizar(
  actor,
  conCodigo.id,
  { nombre: 'Con código web', codigo: '' },
  todo,
);
const audCodigo = await uno<{ cambios: string }>(
  "SELECT cambios FROM llx_integros_auditoria_cambios WHERE modulo = 'categorias' AND fk_element = ? ORDER BY rowid DESC LIMIT 1",
  [conCodigo.id],
);
revisar(
  'quitar el código: queda NULL y se audita',
  sinCodigo.codigo === null &&
    (
      await uno<{ c: string | null }>('SELECT codigo c FROM llx_categorie WHERE rowid = ?', [
        conCodigo.id,
      ])
    ).c === null &&
    audCodigo.cambios.includes('Código rápido'),
  audCodigo,
);
const duplicadoBase = await admin
  .query(
    "INSERT INTO llx_categorie (entity, fk_parent, label, codigo, type) VALUES (1, 0, 'dup', 'PW1', 1)",
  )
  .then(
    () => 'insertó',
    (e: { code?: string }) => e.code,
  );
revisar(
  'la base también lo impide (índice único)',
  duplicadoBase === 'ER_DUP_ENTRY',
  duplicadoBase,
);
await servicio.eliminar(actor, conCodigo.id);
await servicio.eliminar(actor, deProveedor.id);

const ciclo = await error(
  servicio.actualizar(actor, nueva.id, { nombre: 'Prueba web', idPadre: hija.id }, todo),
);
revisar('mover dentro de su subcategoría → 400', ciclo?.status === 400, ciclo);

// ---------------------------------------------------------------- 4. agregar y quitar productos
const enTienda = await uno<{ id: number }>(
  `SELECT p.rowid id FROM llx_product p JOIN llx_product_extrafields pe ON pe.fk_object = p.rowid
    WHERE pe.ecommerce = 1 ORDER BY p.rowid LIMIT 1`,
);
// En mercaboy todos los productos van a la tienda: en la copia se saca uno para probar el filtro.
const fueraTienda = await uno<{ id: number }>(
  'SELECT rowid id FROM llx_product WHERE rowid <> ? ORDER BY rowid LIMIT 1',
  [enTienda?.id ?? 0],
);
await admin.query('UPDATE llx_product_extrafields SET ecommerce = 0 WHERE fk_object = ?', [
  fueraTienda.id,
]);
await admin.query('DELETE FROM llx_integrosecommerce_product WHERE fk_product = ?', [
  fueraTienda.id,
]);
const ids = [enTienda?.id, fueraTienda.id].filter((x): x is number => Boolean(x));
await admin.query(
  'UPDATE llx_integrosecommerce_product SET data_pending = 0 WHERE fk_product IN (?)',
  [ids],
);
const agregados = await servicio.vincular(actor, hija.id, { ids }, todo);
const otra = await servicio.vincular(actor, hija.id, { ids }, todo);
revisar(
  `agregar ${ids.length} productos; repetir no agrega nada`,
  agregados.agregados === ids.length && otra.agregados === 0,
  { agregados, otra },
);
const cola = await filas<{ fk_product: number; data_pending: number }>(
  'SELECT fk_product, data_pending FROM llx_integrosecommerce_product WHERE fk_product IN (?)',
  [ids],
);
revisar(
  'tienda: solo el producto con ecommerce queda pendiente',
  (!enTienda || cola.some((c) => c.fk_product === enTienda.id && Number(c.data_pending) === 1)) &&
    !cola.some((c) => c.fk_product === fueraTienda.id),
  cola,
);
const audElem = await uno<{ card: string; cambios: string }>(
  "SELECT card, cambios FROM llx_integros_auditoria_cambios WHERE modulo = 'categorias' AND fk_element = ? AND card = '/categories/viewcat.php' LIMIT 1",
  [hija.id],
);
revisar(
  'agregar: auditoría con un renglón por elemento',
  (JSON.parse(audElem?.cambios ?? '[]') as unknown[]).length === ids.length,
  audElem,
);
const lista = await servicio.elementos(actor, hija.id, {}, todo);
revisar('elementos de la categoría', lista.total === ids.length, lista);

// ---------------------------------------------------------------- 5. renombrar reenvía el subárbol
await admin.query(
  'UPDATE llx_integrosecommerce_product SET data_pending = 0 WHERE fk_product IN (?)',
  [ids],
);
await servicio.actualizar(
  actor,
  nueva.id,
  { nombre: 'Prueba web 2', idPadre: 5, color: '00aa11', descripcion: 'x' },
  todo,
);
const cola2 = enTienda
  ? await uno<{ data_pending: number }>(
      'SELECT data_pending FROM llx_integrosecommerce_product WHERE fk_product = ?',
      [enTienda.id],
    )
  : null;
revisar(
  'renombrar el padre: el producto de la hija vuelve a la cola de la tienda',
  !enTienda || Number(cola2?.data_pending) === 1,
  cola2,
);

// ---------------------------------------------------------------- 6. eliminar
const conElem = await error(servicio.eliminar(actor, hija.id));
revisar('eliminar con elementos → 409', conElem?.status === 409, conElem);
const quitados = await servicio.desvincular(actor, hija.id, { ids }, todo);
revisar('quitar los productos', quitados.quitados === ids.length, quitados);
const promo = await uno<{ fk_category: number } | undefined>(
  'SELECT fk_category FROM llx_integros_promociones_categories LIMIT 1',
);
if (promo) {
  const r = await servicio.eliminable(actor, promo.fk_category);
  revisar(
    'una categoría con promociones no se elimina',
    !r.eliminable && r.motivos.includes('promociones'),
    r,
  );
}
const r6 = await servicio.eliminable(actor, nueva.id);
revisar(
  'eliminable: avisa que la subcategoría pasa al padre',
  r6.eliminable && r6.subcategorias[0] === 'Hija web',
  r6,
);
await servicio.eliminar(actor, nueva.id);
const despues = await uno<{ fk_parent: number; borrada: number }>(
  'SELECT fk_parent, (SELECT COUNT(*) FROM llx_categorie WHERE rowid = ?) borrada FROM llx_categorie WHERE rowid = ?',
  [nueva.id, hija.id],
);
revisar(
  'eliminar: la hija pasa a Pasillos',
  Number(despues.fk_parent) === 5 && Number(despues.borrada) === 0,
  despues,
);
await servicio.eliminar(actor, hija.id);

// ---------------------------------------------------------------- 7. los demás tipos
for (const clave of ['proveedor', 'cliente', 'contacto', 'cuenta', 'usuario', 'bodega'] as const) {
  const c = await servicio.crear(actor, { tipo: clave, nombre: `Prueba ${clave}` }, todo);
  const [candidato] = await servicio.candidatos(actor, c.id, '', todo);
  if (!candidato) {
    console.log(`  (sin ${clave} para agregar)`);
    await servicio.eliminar(actor, c.id);
    continue;
  }
  const a = await servicio.vincular(actor, c.id, { ids: [candidato.id] }, todo);
  const e = await servicio.elementos(actor, c.id, {}, todo);
  const q = await servicio.desvincular(actor, c.id, { ids: [candidato.id] }, todo);
  await servicio.eliminar(actor, c.id);
  revisar(
    `${clave}: agregar y quitar "${candidato.texto}"`,
    a.agregados === 1 && e.total === 1 && q.quitados === 1,
    { a, e, q },
  );
}

await pool.end();
await admin.end();
mysql(`DROP USER IF EXISTS '${USUARIO}'@'localhost'`);
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
