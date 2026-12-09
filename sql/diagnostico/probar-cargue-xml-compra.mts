/**
 * Sonda del cargue de facturas de proveedor desde el XML de la DIAN (ImportacionXmlCompraService)
 * en una COPIA de mercaboy con el usuario de permisos de producción (usuario-limitado.mts):
 *   X1  leer: el proveedor sale por NIT y las líneas se emparejan por ref. del proveedor y ref.
 *   X2  crear: borrador con la cabecera del XML, las líneas (una libre) y el CUFE.
 *   X3  el mismo XML otra vez: duplicada (por número y por CUFE), no se crea.
 *   X4  una línea que falla (IVA que no existe): el borrador se borra.
 *   X6  el archivo subido queda en los documentos del borrador, con su fila en llx_ecm_files.
 *   X5  elegir otro producto para un código: se guarda la homologación con el NIT y el próximo
 *       XML la trae; cambiarla otra vez borra la anterior (una sola fila por código y NIT).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/probar-cargue-xml-compra.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { existsSync, rmSync, mkdirSync } = await import('node:fs');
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
const { AlmacenesRepositorio } =
  await import('../../libs/domain/src/inventario/almacenes.repositorio.js');
const { AlmacenesService } = await import('../../libs/domain/src/inventario/almacenes.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { FacturasProveedorRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor.repositorio.js');
const { FacturasProveedorEdicionRepositorio } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.repositorio.js');
const { FacturasProveedorEdicionService } =
  await import('../../libs/domain/src/compras/facturas-proveedor-edicion.service.js');
const { RetencionesCompraRepositorio } =
  await import('../../libs/domain/src/compras/retenciones-compra.repositorio.js');
const { RetencionesCompraService } =
  await import('../../libs/domain/src/compras/retenciones-compra.service.js');
const { ImportacionXmlCompraRepositorio } =
  await import('../../libs/domain/src/compras/importacion-xml-compra.repositorio.js');
const { ImportacionXmlCompraService } =
  await import('../../libs/domain/src/compras/importacion-xml-compra.service.js');
const { ADJUNTO } = await import('../../libs/domain/src/compras/factura-xml-dian.ejemplo.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_xml';
const DOCS = join(tmpdir(), 'documentos-prueba-xml');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
const mysql = (sentencia: string) =>
  execFileSync('mysql', [...mysqlArgs, COPIA, '-N', '-e', sentencia], { env: mysqlEnv })
    .toString()
    .trim();
const volcado = join(tmpdir(), `xml-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF mercaboy > ${volcado}`,
  ],
  { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
);
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    '-e',
    `DROP DATABASE IF EXISTS ${COPIA}; CREATE DATABASE ${COPIA} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
  ],
  { env: mysqlEnv },
);
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);

// Proveedor activo con NIT y un precio de compra con referencia del proveedor; otro producto por ref.
const [idProv, nitProv, refFourn, idPorProv] = mysql(
  `SELECT s.rowid, REGEXP_REPLACE(s.siren, '[^0-9]', ''), pfp.ref_fourn, pfp.fk_product
     FROM llx_societe s JOIN llx_product_fournisseur_price pfp ON pfp.fk_soc = s.rowid
     JOIN llx_product p ON p.rowid = pfp.fk_product
    WHERE s.fournisseur = 1 AND s.status = 1 AND LENGTH(REGEXP_REPLACE(s.siren, '[^0-9]', '')) >= 6
      AND pfp.ref_fourn <> '' AND p.tva_tx = 19 AND p.fk_product_type = 0
    ORDER BY pfp.rowid DESC LIMIT 1`,
).split('\t');
const [idPorRef, refProducto] = mysql(
  `SELECT rowid, ref FROM llx_product WHERE fk_product_type = 0 AND tva_tx = 19 AND tosell = 1
     AND rowid <> ${Number(idPorProv)} ORDER BY rowid DESC LIMIT 1`,
).split('\t');
if (!idProv || !idPorRef) throw new Error('La copia no tiene proveedor o productos para la prueba');
// El NIT sin DV: si el siren ya trae el DV pegado, se usa tal cual (se busca con y sin DV).
const xml = (numero: string, cufe: string) =>
  ADJUNTO.replace('900.123.456', nitProv as string)
    .replace('<cbc:ID>FE1234</cbc:ID>', `<cbc:ID>${numero}</cbc:ID>`)
    .replace('abc123cufe', cufe)
    .replace('<cbc:ID>G400</cbc:ID>', `<cbc:ID>${refFourn as string}</cbc:ID>`)
    .replace(
      '<cbc:ID schemeID="010">7701234567890</cbc:ID>',
      `<cbc:ID schemeID="010">${refProducto as string}</cbc:ID>`,
    )
    .replace('schemeID="7" schemeName="31"', 'schemeName="31"');
const archivo = (texto: string) => ({
  originalname: 'ad.xml',
  buffer: Buffer.from(texto),
  size: Buffer.byteLength(texto),
});

const pool = (usuario?: string, clave?: string) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user: usuario,
    password: clave,
    database: COPIA,
    dateStrings: true,
    decimalNumbers: false,
    supportBigNumbers: true,
    bigNumberStrings: true,
    timezone: 'local',
  });
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, [
  'sql/2026-12-05_facturas-proveedor-borrador.sql',
  'sql/2026-12-05_facturas-proveedor-lineas.sql',
  'sql/2026-12-08_xml-homologacion.sql',
]);
const conexion = pool(limitado.usuario, limitado.clave);
const db = drizzle({ client: conexion, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(db), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(db, conexion as never);
const reloj = new Reloj();
const almacenes = new AlmacenesService(new AlmacenesRepositorio(db));
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS : env[k]),
} as never);
const documentos = new DocumentosService(
  new DocumentosRepositorio(db),
  transacciones,
  constantes,
  config,
  reloj,
);
const edicion = new FacturasProveedorEdicionService(
  new FacturasProveedorEdicionRepositorio(),
  new FacturasProveedorRepositorio(db),
  new OrdenesCompraRepositorio(db),
  transacciones,
  constantes,
  new AlcanceComprasService(constantes, almacenes),
  almacenes,
  documentos,
  reloj,
  new RetencionesCompraService(new RetencionesCompraRepositorio(), constantes),
  new RetencionesCompraRepositorio(),
);
const servicio = new ImportacionXmlCompraService(
  new ImportacionXmlCompraRepositorio(db),
  edicion,
  transacciones,
  reloj,
  documentos,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

let fallas = 0;
const revisar = (nombre: string, ok: boolean, detalle: unknown = '') => {
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` ${JSON.stringify(detalle)}`}`);
};
const error = async (p: Promise<unknown>) => {
  try {
    await p;
    return '';
  } catch (e) {
    const r = (e as { response?: { error?: string } }).response;
    return r?.error ?? (e as Error).message;
  }
};

try {
  const numero = `XMLPRUEBA${process.pid}`;
  const cufe = `cufe-prueba-${process.pid}`;
  const l = await servicio.leer(admin, archivo(xml(numero, cufe)), todo);
  revisar('X1 proveedor por NIT', l.proveedor?.id === Number(idProv), l.proveedor);
  revisar('X1 sin bloqueos', l.bloqueos.length === 0, l.bloqueos);
  revisar(
    'X1 emparejadas',
    l.lineas[0]?.producto?.id === Number(idPorProv) &&
      l.lineas[0]?.producto?.fuente === 'proveedor' &&
      l.lineas[1]?.producto?.id === Number(idPorRef) &&
      l.lineas[2]?.producto === null,
    l.lineas.map((x) => x.producto),
  );

  const c = await servicio.crear(
    admin,
    archivo(xml(numero, cufe)),
    { lineas: [{ indice: 2, idProducto: null, tipo: 0 }] },
    todo,
  );
  const cab = mysql(
    `SELECT f.fk_soc, f.ref_supplier, f.datef, f.date_lim_reglement, f.fk_statut, fe.cufe
       FROM llx_facture_fourn f LEFT JOIN llx_facture_fourn_extrafields fe ON fe.fk_object = f.rowid
      WHERE f.rowid = ${c.id}`,
  ).split('\t');
  revisar(
    'X2 cabecera',
    cab.join('|') === `${idProv}|${numero}|2026-12-01|2026-12-31|0|${cufe}`,
    cab,
  );
  const lineas = mysql(
    `SELECT CONCAT_WS(':', IFNULL(fk_product, '-'), qty + 0, ROUND(pu_ht, 4) + 0, remise_percent + 0, ROUND(tva_tx), ROUND(total_ht, 2) + 0)
       FROM llx_facture_fourn_det WHERE fk_facture_fourn = ${c.id} ORDER BY rang, rowid`,
  ).split('\n');
  revisar(
    'X2 líneas',
    lineas.join(' ') ===
      `${idPorProv}:2:5000:0:19:10000 ${idPorRef}:3:3333.3333:10:19:9000 -:1:2500:100:0:0`,
    lineas,
  );

  const carpeta = join(
    DOCS,
    'fournisseur/facture',
    `${c.id % 10}`,
    `${Math.floor(c.id / 10) % 10}`,
    c.ref,
  );
  const indice = mysql(
    `SELECT CONCAT_WS(':', filepath, filename, src_object_type, src_object_id) FROM llx_ecm_files
      WHERE src_object_type = 'invoice_supplier' AND src_object_id = ${c.id}`,
  );
  revisar(
    'X6 XML adjunto',
    existsSync(join(carpeta, 'ad.xml')) &&
      indice ===
        `fournisseur/facture/${c.id % 10}/${Math.floor(c.id / 10) % 10}/${c.ref}:ad.xml:invoice_supplier:${c.id}` &&
      !c.avisos.some((a) => /adjuntar/.test(a)),
    { indice, avisos: c.avisos },
  );

  const dup = await error(servicio.crear(admin, archivo(xml(numero, cufe)), { lineas: [] }, todo));
  revisar('X3 duplicada por número', /ya está registrada/.test(dup), dup);
  const dupCufe = await error(
    servicio.crear(admin, archivo(xml(`${numero}B`, cufe)), { lineas: [] }, todo),
  );
  revisar('X3 duplicada por CUFE', /ya está registrada/.test(dupCufe), dupCufe);

  const antes = mysql('SELECT COUNT(*) FROM llx_facture_fourn');
  const mala = xml(`${numero}C`, `${cufe}C`).replaceAll(
    '<cbc:Percent>19.00</cbc:Percent>',
    '<cbc:Percent>7.77</cbc:Percent>',
  );
  const falla = await error(servicio.crear(admin, archivo(mala), { lineas: [] }, todo));
  revisar(
    'X4 línea que falla: sin borrador',
    falla !== '' && mysql('SELECT COUNT(*) FROM llx_facture_fourn') === antes,
    falla,
  );

  // X5: el código del producto por referencia se homologa a otro producto y luego se cambia.
  const homologar = async (sufijo: string, idProducto: number) => {
    const r = await servicio.crear(
      admin,
      archivo(xml(`${numero}${sufijo}`, `${cufe}${sufijo}`)),
      { lineas: [{ indice: 1, idProducto }] },
      todo,
    );
    const filas = mysql(
      `SELECT CONCAT_WS(':', fk_product, fk_homologado, tipo, origen_homologacion, TRIM(fk_ref_facture))
         FROM llx_productos_homologados
        WHERE TRIM(fk_ref_facture) = '${refProducto as string}' AND nit_proveedor = '${nitProv as string}'`,
    );
    const otra = await servicio.leer(
      admin,
      archivo(xml(`${numero}L${sufijo}`, `L${sufijo}`)),
      todo,
    );
    return { r, filas, linea: otra.lineas[1]?.producto };
  };
  const h1 = await homologar('H', Number(idPorProv));
  revisar(
    'X5 homologación guardada',
    h1.filas === `${idPorProv}:${idPorProv}:1:1:${refProducto as string}` &&
      !h1.r.avisos.some((a) => /homologación/.test(a)),
    h1,
  );
  revisar(
    'X5 el próximo XML la trae',
    h1.linea?.id === Number(idPorProv) && h1.linea.fuente === 'homologacion',
    h1.linea,
  );
  const h2 = await homologar('I', Number(idPorRef));
  revisar(
    'X5 cambiarla borra la anterior',
    h2.filas === `${idPorRef}:${idPorRef}:1:1:${refProducto as string}` &&
      h2.linea?.id === Number(idPorRef),
    h2,
  );
  // Hora local de la aplicación (TZ), no la del servidor MySQL (UTC).
  const fecha = mysql(
    `SELECT DATE_FORMAT(MAX(fecha_ultima_homologacion), '%Y-%m-%dT%H:%i:%s')
       FROM llx_productos_homologados WHERE nit_proveedor = '${nitProv as string}'`,
  );
  revisar(
    'X5 fecha en hora local',
    Math.abs(new Date(fecha).getTime() - Date.now()) < 120_000,
    fecha,
  );
} catch (e) {
  fallas++;
  console.log('FALLA', e);
} finally {
  await conexion.end();
  borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  // Sin copias vivas: ocupan el disco del servidor.
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
    env: mysqlEnv,
  });
  rmSync(DOCS, { recursive: true, force: true });
}
console.log(fallas === 0 ? '\nTodo bien.' : `\n${fallas} fallas.`);
process.exit(fallas === 0 ? 0 : 1);
