/**
 * Prueba de la ficha de productos de la aplicación web (FichaProductoService) sobre una COPIA de
 * mercaboy, con un usuario MySQL que tiene SELECT, los mismos permisos que erp_node hoy en
 * mercaboy y los de sql/2026-12-01_ficha-productos-web.sql (así también se prueban los GRANT).
 * Comprueba:
 *  1. Crear: IVA de la plantilla, precio sin IVA calculado, historial de precio (product_price e
 *     integros_productos_precios), códigos de barras, categoría, campos adicionales, cola de la
 *     tienda en línea y evento AC_PRODUCT_CREATE.
 *  2. Un código de barras que ya tiene otro producto → 409.
 *  3. Cambiar la plantilla (19 % → 5 %): conserva el precio con IVA, recalcula sin IVA, deja
 *     historial y auditoría; los campos adicionales que la ficha no edita se conservan.
 *  4. Pestañas: notas con auditoría, foto en documents/produit/<ref> indexada en ecm_files y
 *     marcada como imagen pendiente en la tienda; eventos del producto.
 *  5. Un producto con existencias no se puede eliminar; uno sin uso se elimina con sus datos.
 *  6. Categorías de proveedor (las "líneas", tabla propia llx_erp_categorie_proveedor_producto,
 *     script aplicado dos veces a la copia): crear con una, editar sin enviarlas las conserva, el
 *     listado filtra por el código de la línea, y eliminar el producto borra el vínculo.
 * Los avisos a los POS se registran en memoria (no se llama a ningún WSS).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-ficha-productos.mts
 *
 * Usa las credenciales de .env y deja la copia mercaboy_prueba_productos para revisarla.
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
const { ListadoProductosRepositorio, CAMPOS_PRODUCTO } =
  await import('../../libs/domain/src/productos/listado-productos.repositorio.js');
const { validarConsulta } = await import('../../libs/database/src/grilla/consulta-grilla.js');
const { FichaProductoRepositorio } =
  await import('../../libs/domain/src/productos/ficha-producto.repositorio.js');
const { FichaProductoService } =
  await import('../../libs/domain/src/productos/ficha-producto.service.js');
const { PestanasProductoService } =
  await import('../../libs/domain/src/productos/pestanas-producto.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { mkdtemp, readdir } = await import('node:fs/promises');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_productos';
const USUARIO = 'erp_productos_prueba';
const CLAVE = `Pr-${randomBytes(12).toString('base64url')}#9x`;
const SOCKET = '/var/lib/mysql/mysql.sock';
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const mysql = (sql: string, base?: string) =>
  execFileSync('mysql', [...mysqlArgs, ...(base ? [base] : []), '-e', sql], { env: mysqlEnv });

// ---------------------------------------------------------------- copia y permisos
const volcado = join(tmpdir(), `productos-${process.pid}.sql`);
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
// Categorías de proveedor en productos: el script dos veces (idempotente), sin sus GRANT (van abajo).
const SCRIPT_LINEAS = 'sql/2026-12-04_categorias-proveedor-producto.sql';
const sinGrant = readFileSync(SCRIPT_LINEAS, 'utf8')
  .split('\n')
  .filter((l) => !l.startsWith('GRANT'))
  .join('\n');
for (let i = 0; i < 2; i++) mysql(sinGrant, COPIA);
// Los permisos que erp_node tiene HOY en mercaboy, más los del script nuevo.
const actuales = execFileSync(
  'mysql',
  [...mysqlArgs, '-N', '-e', "SHOW GRANTS FOR 'erp_node'@'127.0.0.1'"],
  {
    env: mysqlEnv,
  },
)
  .toString()
  .split('\n')
  .filter((l) => l.includes('`mercaboy`.`'))
  .map((l) => l.trim());
const nuevos = [
  readFileSync('sql/2026-12-01_ficha-productos-web.sql', 'utf8'),
  readFileSync(SCRIPT_LINEAS, 'utf8'),
]
  .join('\n')
  .split('\n')
  .filter((l) => l.startsWith('GRANT'));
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
const avisos: unknown[] = [];
const servicio = new FichaProductoService(
  new FichaProductoRepositorio(db),
  new TransaccionesLegado(db, pool as never),
  new ConstantesService(new ConstantesRepositorio(db)),
  { avisar: (a: unknown) => avisos.push(a) } as never,
  new Reloj(),
);
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const uno = async <T,>(sql: string, params: unknown[] = []): Promise<T> =>
  ((await admin.query(sql, params))[0] as T[])[0] as T;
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
    return {
      status: (e as { status?: number }).status,
      cuerpo: (e as { response?: unknown }).response,
    };
  }
};

const categoria = await uno<{ rowid: number }>(
  'SELECT rowid FROM llx_categorie WHERE type = 0 LIMIT 1',
);
await admin.query(
  "INSERT INTO llx_categorie (entity, fk_parent, label, type, codigo, visible) VALUES (1, 0, 'Línea de prueba web', 1, 'LPRWEB', 0)",
);
const linea = await uno<{ rowid: number }>(
  "SELECT rowid FROM llx_categorie WHERE codigo = 'LPRWEB' AND type = 1",
);
const lineas = async (id: number) =>
  Number(
    (
      await uno<{ n: number }>(
        'SELECT COUNT(*) n FROM llx_erp_categorie_proveedor_producto WHERE fk_product = ?',
        [id],
      )
    ).n,
  );
const existente = await uno<{ fk_product: number; barcode: string }>(
  'SELECT fk_product, barcode FROM llx_product_barcode LIMIT 1',
);

// 1. Crear
const nuevo = await servicio.crear(actor, {
  ref: 'PRUEBA-WEB-1',
  nombre: 'Producto de prueba web',
  idPlantilla: 15,
  precioVenta: '11900',
  precioMinimo: '10000',
  codigosBarras: ['PRUEBAWEB0001', 'PRUEBAWEB0002'],
  idsCategorias: [categoria.rowid],
  idsCategoriasProveedor: [linea.rowid],
  ecommerce: true,
  ventaGramos: true,
});
const p = await uno<Record<string, unknown>>(
  'SELECT CAST(price AS DECIMAL(24,2)) ht, CAST(price_ttc AS DECIMAL(24,2)) ttc, CAST(tva_tx AS DECIMAL(7,2)) iva, price_base_type b FROM llx_product WHERE rowid = ?',
  [nuevo.id],
);
revisar(
  'crear: IVA 19 de la plantilla y precio sin IVA 10.000',
  p.ht === '10000.00' && p.ttc === '11900.00' && p.iva === '19.00' && p.b === 'TTC',
  p,
);
const hist = await uno<Record<string, number>>(
  `SELECT (SELECT COUNT(*) FROM llx_product_price WHERE fk_product = ?) pp,
          (SELECT COUNT(*) FROM llx_integros_productos_precios WHERE id_producto = ?) ip,
          (SELECT COUNT(*) FROM llx_product_barcode WHERE fk_product = ?) cb,
          (SELECT COUNT(*) FROM llx_categorie_product WHERE fk_product = ?) cat,
          (SELECT data_pending + price_pending + image_pending FROM llx_integrosecommerce_product WHERE fk_product = ?) eco,
          (SELECT venta_gramos FROM llx_product_extrafields WHERE fk_object = ?) vg,
          (SELECT COUNT(*) FROM llx_actioncomm WHERE fk_element = ? AND elementtype = 'product' AND code = 'AC_PRODUCT_CREATE') ev`,
  Array(7).fill(nuevo.id),
);
revisar(
  'crear: historial, códigos, categoría, extras, tienda y evento',
  Number(hist.pp) === 1 &&
    Number(hist.ip) === 1 &&
    Number(hist.cb) === 2 &&
    Number(hist.cat) === 1 &&
    Number(hist.eco) === 3 &&
    Number(hist.vg) === 1 &&
    Number(hist.ev) === 1,
  hist,
);

// 2. Código repetido
const dup = await error(
  servicio.crear(actor, {
    ref: 'PRUEBA-WEB-2',
    nombre: 'Otro',
    idPlantilla: 15,
    precioVenta: '1000',
    codigosBarras: [existente.barcode],
  }),
);
revisar('código de barras de otro producto → 409', dup?.status === 409, dup);

// 3. Cambiar plantilla
await admin.query('UPDATE llx_product_extrafields SET unidad_medida = ? WHERE fk_object = ?', [
  12,
  nuevo.id,
]);
const {
  id: _i,
  plantilla: _pl,
  iva: _iv,
  precioVenta: _pv,
  precioSinIva: _ps,
  precioMinimo: _pm,
  costo: _c,
  stock: _s,
  stockPorBodega: _sb,
  creado: _cr,
  modificado: _m,
  ...datos
} = nuevo;
void [_i, _pl, _iv, _pv, _ps, _pm, _c, _s, _sb, _cr, _m];
await servicio.actualizar(actor, nuevo.id, { ...datos, idPlantilla: 16 });
const p2 = await uno<Record<string, unknown>>(
  `SELECT CAST(p.price AS DECIMAL(24,2)) ht, CAST(p.price_ttc AS DECIMAL(24,2)) ttc, CAST(p.tva_tx AS DECIMAL(7,2)) iva,
     (SELECT COUNT(*) FROM llx_product_price WHERE fk_product = p.rowid) pp,
     (SELECT unidad_medida FROM llx_product_extrafields WHERE fk_object = p.rowid) um,
     (SELECT cambios FROM llx_integros_auditoria_cambios WHERE elementtype = 'product' AND fk_element = p.rowid ORDER BY rowid DESC LIMIT 1) aud
   FROM llx_product p WHERE p.rowid = ?`,
  [nuevo.id],
);
revisar(
  'plantilla 5 %: conserva 11.900 con IVA, recalcula sin IVA, historial y auditoría',
  p2.ttc === '11900.00' &&
    p2.ht === '11333.33' &&
    p2.iva === '5.00' &&
    Number(p2.pp) === 2 &&
    String(p2.aud).includes('tva_tx'),
  p2,
);
revisar('editar: conserva los campos adicionales que no edita', Number(p2.um) === 12, p2);

// 6. Categorías de proveedor (líneas)
const avisosAntesLineas = avisos.length;
revisar('líneas: crear guarda la categoría de proveedor', (await lineas(nuevo.id)) === 1);
const otraCategoria = await error(
  servicio.actualizar(actor, nuevo.id, { ...datos, idsCategoriasProveedor: [categoria.rowid] }),
);
revisar(
  'líneas: una categoría de producto no sirve como línea → 400',
  otraCategoria?.status === 400,
);
await servicio.actualizar(actor, nuevo.id, {
  ...datos,
  idPlantilla: 16,
  idsCategoriasProveedor: null,
  nombre: 'Producto de prueba web (editado)',
});
revisar('líneas: editar sin enviarlas las conserva', (await lineas(nuevo.id)) === 1);
const listado = await new ListadoProductosRepositorio(db).consultar(
  validarConsulta(CAMPOS_PRODUCTO, {
    cantidad: 10,
    filtros: [{ campo: 'categoriasProveedor', operador: 'contiene', valores: ['LPRWEB'] }],
  }),
  1,
);
revisar(
  'líneas: el listado filtra por el código de la línea',
  listado.total === 1 &&
    listado.filas[0]?.id === nuevo.id &&
    listado.filas[0]?.categoriasProveedor === 'LPRWEB · Línea de prueba web',
  listado,
);
await servicio.actualizar(actor, nuevo.id, {
  ...datos,
  idPlantilla: 16,
  idsCategoriasProveedor: [],
});
revisar('líneas: quitarlas borra el vínculo', (await lineas(nuevo.id)) === 0);
await servicio.actualizar(actor, nuevo.id, {
  ...datos,
  idPlantilla: 16,
  idsCategoriasProveedor: [linea.rowid],
});
const avisosLineas = avisos.length - avisosAntesLineas;

// 4. Pestañas
const transacciones = new TransaccionesLegado(db, pool as never);
const constantes = new ConstantesService(new ConstantesRepositorio(db));
const raizDocs = await mkdtemp(join(tmpdir(), 'productos-docs-'));
const pestanas = new PestanasProductoService(
  new FichaProductoRepositorio(db),
  new DocumentosService(
    new DocumentosRepositorio(db),
    transacciones,
    constantes,
    { dolibarrDocumentsRoot: raizDocs } as never,
    new Reloj(),
  ),
  transacciones,
  constantes,
  { avisar: (a: unknown) => avisos.push(a) } as never,
  new Reloj(),
);
const todo = () => true;
await pestanas.guardarNotas(
  actor,
  nuevo.id,
  { publica: 'Presentación 500 g', privada: null },
  todo,
);
const nota = await uno<Record<string, unknown>>(
  `SELECT p.note_public,
     (SELECT COUNT(*) FROM llx_integros_auditoria_cambios WHERE card = '/product/note.php' AND fk_element = p.rowid) a
   FROM llx_product p WHERE p.rowid = ?`,
  [nuevo.id],
);
revisar(
  'notas: guardadas con auditoría',
  nota.note_public === 'Presentación 500 g' && Number(nota.a) === 1,
  nota,
);
await admin.query(
  'UPDATE llx_integrosecommerce_product SET data_pending = 0, price_pending = 0, image_pending = 0 WHERE fk_product = ?',
  [nuevo.id],
);
await pestanas.subirDocumento(
  actor,
  nuevo.id,
  { originalname: 'frente.jpg', buffer: Buffer.from('JPG'), size: 3 },
  todo,
);
const lista = await pestanas.listarDocumentos(actor, nuevo.id, todo);
const enDisco = await readdir(join(raizDocs, 'produit', 'PRUEBA-WEB-1'));
const docs = await uno<Record<string, number>>(
  `SELECT (SELECT COUNT(*) FROM llx_ecm_files WHERE filepath = 'produit/PRUEBA-WEB-1' AND src_object_type = 'product') ecm,
          (SELECT image_pending FROM llx_integrosecommerce_product WHERE fk_product = ?) img`,
  [nuevo.id],
);
revisar(
  'foto: en produit/<ref>, indexada y pendiente en la tienda',
  lista.documentos.length === 1 &&
    enDisco.includes('frente.jpg') &&
    Number(docs.ecm) === 1 &&
    Number(docs.img) === 1,
  { lista: lista.documentos, enDisco, docs },
);
await pestanas.eliminarDocumento(actor, nuevo.id, 'frente.jpg', todo);
const ecmFin = await uno<{ n: number }>(
  "SELECT COUNT(*) n FROM llx_ecm_files WHERE filepath = 'produit/PRUEBA-WEB-1'",
);
revisar('foto eliminada del disco y de ecm_files', Number(ecmFin.n) === 0, ecmFin);
const ev = await pestanas.eventos(actor, nuevo.id, {}, todo);
revisar(
  `eventos del producto (${ev.total}): creación y modificaciones`,
  ev.total >= 2 && ev.eventos.some((e) => e.codigo === 'AC_PRODUCT_CREATE'),
  ev.eventos.map((e) => e.codigo),
);
rmSync(raizDocs, { recursive: true, force: true });
const avisosFotos = avisos.length - 2 - avisosLineas;

// 4b. Pestaña Precios: redondeo, historial con anterior y margen, auditoría, tienda
await admin.query(
  'UPDATE llx_integrosecommerce_product SET price_pending = 0 WHERE fk_product = ?',
  [nuevo.id],
);
const avisosAntesPrecio = avisos.length;
await servicio.cambiarPrecio(actor, nuevo.id, {
  precioVenta: '12500.4',
  precioMinimo: '12000',
  margen: '18.5',
});
const pr = await uno<Record<string, unknown>>(
  `SELECT CAST(p.price_ttc AS DECIMAL(24,2)) ttc, CAST(p.price_min_ttc AS DECIMAL(24,2)) mn,
     (SELECT CONCAT(CAST(precio_anterior AS DECIMAL(20,2)), '>', CAST(precio_venta AS DECIMAL(20,2)), ' m', margen, ' n', price_level)
        FROM llx_integros_productos_precios WHERE id_producto = p.rowid ORDER BY rowid DESC LIMIT 1) ipp,
     (SELECT price_pending FROM llx_integrosecommerce_product WHERE fk_product = p.rowid) eco,
     (SELECT COUNT(*) FROM llx_integros_auditoria_cambios WHERE card = '/custom/precios/product/price.php' AND fk_element = p.rowid) aud
   FROM llx_product p WHERE p.rowid = ?`,
  [nuevo.id],
);
revisar(
  'precio: 12.500 redondeado, mínimo 12.000, historial 11900>12500 con margen, tienda y auditoría',
  pr.ttc === '12500.00' &&
    pr.mn === '12000.00' &&
    pr.ipp === '11900.00>12500.00 m18.50 n0' &&
    Number(pr.eco) === 1 &&
    Number(pr.aud) === 1,
  pr,
);
const vistaPrecios = await servicio.precios(actor, nuevo.id, {}, true);
revisar(
  `historial de precios (${vistaPrecios.total}) del más reciente al más antiguo`,
  vistaPrecios.historial[0]?.precioVenta === '12500.00' && vistaPrecios.total >= 3,
  vistaPrecios.historial.slice(0, 3),
);
const avisosPrecio = avisos.length - avisosAntesPrecio;

// 5. Eliminar
const conStock = await uno<{ fk_product: number }>(
  'SELECT fk_product FROM llx_product_stock WHERE reel <> 0 LIMIT 1',
);
const r = await servicio.eliminable(actor, conStock.fk_product);
revisar(`producto ${conStock.fk_product} con existencias: no se elimina`, !r.eliminable, r);
await admin.query('DELETE FROM llx_integrosecommerce_product WHERE fk_product = ?', [nuevo.id]);
await servicio.eliminar(actor, nuevo.id);
const fin = await uno<Record<string, number>>(
  `SELECT (SELECT COUNT(*) FROM llx_product WHERE rowid = ?) p,
          (SELECT COUNT(*) FROM llx_product_barcode WHERE fk_product = ?) cb,
          (SELECT COUNT(*) FROM llx_product_price WHERE fk_product = ?) pp,
          (SELECT COUNT(*) FROM llx_actioncomm WHERE code = 'AC_PRODUCT_DELETE' AND note LIKE ?) ev`,
  [nuevo.id, nuevo.id, nuevo.id, `%(id ${nuevo.id})%`],
);
revisar('líneas: eliminar el producto borra su vínculo', (await lineas(nuevo.id)) === 0);
revisar(
  'eliminar: borra producto, códigos e historial; deja AC_PRODUCT_DELETE',
  Number(fin.p) === 0 && Number(fin.cb) === 0 && Number(fin.pp) === 0 && Number(fin.ev) === 1,
  fin,
);
revisar(
  `avisos a los POS: crear, cambio de precio, ${avisosFotos} de fotos y eliminar`,
  avisos.length === 3 + avisosFotos + avisosPrecio + avisosLineas &&
    avisosFotos === (nuevo.publicado ? 2 : 0),
  avisos.length,
);

await pool.end();
await admin.end();
mysql(`DROP USER IF EXISTS '${USUARIO}'@'localhost'`);
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
