/**
 * Comparador de Bodega (EWM) · Cargar remisiones: el mismo Excel leído y guardado por
 * class/procesar_remision_xlsx.php del ERP clásico (por php/bodega-copia.php, como lo envía la
 * pantalla) y por erp-node (CargueRemisionesService con los permisos de producción), cada lado en
 * su copia.
 *
 *   COMPARADOR_ORIGEN=mercaboy_prueba_capturas \
 *     npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-bodega-cargue-remisiones.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { TransaccionesLegado } =
  await import('../../libs/database/src/transactions/transacciones-legado.service.js');
const { RemisionesRepositorio } =
  await import('../../libs/domain/src/bodega/remisiones.repositorio.js');
const { RemisionesEdicionService } =
  await import('../../libs/domain/src/bodega/remisiones-edicion.service.js');
const { TercerosRepositorio } =
  await import('../../libs/domain/src/terceros/terceros.repositorio.js');
const { ConsultaStockRepositorio } =
  await import('../../libs/domain/src/inventario/consulta-stock.repositorio.js');
const { ConsultaStockService } =
  await import('../../libs/domain/src/inventario/consulta-stock.service.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');
const { CargueRemisionesService } =
  await import('../../libs/domain/src/bodega/cargue-remisiones.service.js');
const { crearXlsx, formatearFecha } = await import('../../libs/shared/src/index.js');
const { writeFileSync } = await import('node:fs');

const env = process.env;
const P = 'mercaboy_prueba_cr_php';
const E = 'mercaboy_prueba_cr_erp';
const ORIGEN = env.COMPARADOR_ORIGEN ?? 'mercaboy';
if (ORIGEN !== 'mercaboy' && !ORIGEN.includes('prueba')) throw new Error('Origen no permitido');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const volcado = join(tmpdir(), `rem-cargue-${process.pid}.sql`);
const copiar = (de: string, a: string) => {
  execFileSync(
    'sh',
    [
      '-c',
      `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${de} > ${volcado}`,
    ],
    { env: mysqlEnv, stdio: ['ignore', 'ignore', 'ignore'] },
  );
  execFileSync(
    'mysql',
    [
      ...mysqlArgs,
      '-e',
      `DROP DATABASE IF EXISTS ${a}; CREATE DATABASE ${a} CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
    ],
    { env: mysqlEnv },
  );
  execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${a} < ${volcado}`], { env: mysqlEnv });
  rmSync(volcado);
};
let limpio = false;
let borrarLimitado = () => {};
const limpiar = () => {
  if (limpio) return;
  limpio = true;
  borrarLimitado();
  if (!env.CONSERVAR_COPIAS) {
    execFileSync(
      'mysql',
      [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${P}; DROP DATABASE IF EXISTS ${E}`],
      { env: mysqlEnv },
    );
  }
};
process.on('exit', limpiar);
copiar(ORIGEN, P);

const pool = (database: string, user = env.LEGACY_DB_USER, password = env.LEGACY_DB_PASSWORD) =>
  createPool({
    socketPath: '/var/lib/mysql/mysql.sock',
    user,
    password,
    database,
    dateStrings: true,
    timezone: 'local',
  });
type Filas = Array<Record<string, unknown>>;
type Pool = ReturnType<typeof pool>;
const q = async (d: Pool, s: string, p: unknown[] = []) =>
  ((await d.query(s, p)) as unknown as [Filas])[0];

// ── Siembra: un cliente con documento y dos productos sin lotes; sin remisiones ──
const db0 = pool(P);
const uno = async (s: string) => Number((await q(db0, s))[0]?.rowid ?? 0);
const DOC = '9031092777';
const CLIENTE = await uno('SELECT rowid FROM llx_societe ORDER BY rowid LIMIT 1');
await db0.query("UPDATE llx_societe SET siren = '' WHERE siren = ?", [DOC]);
await db0.query('UPDATE llx_societe SET client = 1, status = 1, siren = ? WHERE rowid = ?', [
  DOC,
  CLIENTE,
]);
const productos = await q(
  db0,
  "SELECT rowid, ref FROM llx_product WHERE ref <> '' AND entity IN (0, 1) ORDER BY rowid LIMIT 2",
);
const [A, B] = productos.map((p) => ({ id: Number(p.rowid), ref: String(p.ref) }));
if (!A || !B) throw new Error('El origen no tiene dos productos');
await db0.query('UPDATE llx_product SET tobatch = 0, fk_product_type = 0 WHERE rowid IN (?, ?)', [
  A.id,
  B.id,
]);
for (const t of ['integros_remisiondet', 'integros_remision']) {
  await db0.query(`DELETE FROM llx_${t}`);
}
await db0.end();
copiar(P, E);

const dbP = pool(P);
const dbE = pool(E);
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
const limitado = usuarioLimitado(mysqlArgs, mysqlEnv, E, [
  'sql/2026-12-10_bodega-remisiones.sql',
  'sql/2026-12-11_bodega-remisiones-edicion.sql',
]);
borrarLimitado = () => borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
const dbServicios = pool(E, limitado.usuario, limitado.clave);
const dbErp = drizzle({ client: dbServicios, schema: esquema, mode: 'default' }) as never;
const tercerosRepo = new TercerosRepositorio(dbErp);
const terceros = {
  paraDocumento: async (id: number, tipo: 'cliente' | 'proveedor', entity: number, tx?: never) =>
    (await tercerosRepo.paraDocumento({ id }, tipo, entity, tx))[0] ?? null,
  porDocumentoParaDocumento: (documento: string, tipo: 'cliente' | 'proveedor', entity: number) =>
    tercerosRepo.paraDocumento({ documento }, tipo, entity),
};
const stock = new ConsultaStockService(new ConsultaStockRepositorio(dbErp));
const repo = new RemisionesRepositorio(dbErp);
const edicion = new RemisionesEdicionService(
  repo,
  terceros as never,
  stock,
  {
    valores: async (nombres: string[]) =>
      new Map(
        (
          await q(
            dbE,
            'SELECT name, value FROM llx_const WHERE name IN (?) AND entity IN (0, 1) ORDER BY entity',
            [nombres],
          )
        ).map((f) => [String(f.name), String(f.value)]),
      ),
  } as never,
  new TransaccionesLegado(dbErp, dbServicios as never),
  new Reloj(),
);
const cargue = new CargueRemisionesService(edicion, repo, terceros as never, stock, new Reloj());
const admin = { id: 1, login: 'Integros365', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

const php = (peticion: Record<string, unknown>) => {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/bodega-copia.php',
    ],
    {
      env: { ...env, COPIA: P, PETICION: JSON.stringify({ usuario: 1, ...peticion }) },
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const texto = r.stdout.toString();
  const json = texto.slice(texto.indexOf('{'));
  try {
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    throw new Error(`PHP: ${r.stderr.toString()} ${texto.slice(0, 2000)}`);
  }
};

let iguales = 0;
let diferencias = 0;
let esperadas = 0;
const comparar = (nombre: string, a: unknown, b: unknown, esperada?: string) => {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja === jb && !esperada) {
    iguales++;
    console.log(`  = ${nombre}`);
  } else if (esperada) {
    esperadas++;
    console.log(`  ~ ${nombre} (ESPERADA: ${esperada})${ja === jb ? ' [ahora iguales]' : ''}`);
    if (ja !== jb) console.log(`      PHP ${ja.slice(0, 900)}\n      ERP ${jb.slice(0, 900)}`);
  } else {
    diferencias++;
    console.log(`  ✗ ${nombre}\n      PHP ${ja.slice(0, 2500)}\n      ERP ${jb.slice(0, 2500)}`);
  }
};

// ── El Excel: la plantilla de integros con dos productos, uno inexistente y la fecha de ayer ──
const ayer = new Date();
ayer.setDate(ayer.getDate() - 1);
const fechaIso = formatearFecha(ayer);
const fechaTexto = fechaIso.split('-').reverse().join('/');
const filas = [
  ['Fecha Rem.', fechaTexto],
  ['Emisor:'],
  ['EMPRESA'],
  ['Receptor:'],
  ['Ana Pérez', DOC, 'Calle 1', '111141 Bogotá', '3001234567'],
  ['Producto', 'Cantidad', 'Valor Bruto', '% Descuento', '% Impuestos'],
  [`${A.ref} `, 10, 90, 10, 19],
  [B.ref, 3, 1234.56, 0, 5],
  ['NOEXISTE-CR', 1, 5, 0, 19],
];
const contenido = crearXlsx([
  { nombre: 'R', filas: filas.map((f) => ({ celdas: f.map((v) => ({ v })) })) },
]);
const ruta = join(tmpdir(), `cargue-remision-${process.pid}.xlsx`);
writeFileSync(ruta, contenido);
process.on('exit', () => rmSync(ruta, { force: true }));
const archivo = { originalname: 'cargue.xlsx', buffer: contenido, size: contenido.length };

console.log('1. Leer el archivo');
const leidoP = php({ funcion: 'cargue:leer', archivo: ruta }) as {
  status: number;
  RemisionInfo: { items: Array<{ mensaje: string; valor: string }> };
  Receptor: { items: Array<{ mensaje: string; valor: string; status: number }> };
  Productos: Array<Record<string, unknown>>;
};
const leidoE = await cargue.leer(admin, todo, archivo);
comparar('lee la fecha', leidoP.RemisionInfo.items[0]?.valor, fechaTexto);
comparar('fecha para guardar', fechaIso, leidoE.fecha);
const idP = leidoP.Receptor.items.find((i) => i.mensaje === 'Identificación');
comparar(
  'cliente encontrado por su documento',
  { documento: idP?.valor, existe: idP?.status === 0 },
  { documento: leidoE.tercero.documento, existe: leidoE.tercero.id === CLIENTE },
);
comparar(
  'productos encontrados por su referencia',
  leidoP.Productos.map((p) => [Number(p.fk_product ?? 0) || null, Number(p.status) === 1]),
  leidoE.lineas.map((l) => [l.idProducto, l.valida]),
);
comparar(
  'cantidad, valor bruto, descuento e impuesto de cada fila',
  leidoP.Productos.map((p) =>
    [p.cantidad, p.precioUnitario, p.porcentajeDescuento, p.porcentajeImpuestos].map(Number),
  ),
  leidoE.lineas.map((l) => [l.cantidad, l.precio, l.descuento, l.iva].map(Number)),
);
comparar(
  'total sin IVA de cada fila',
  leidoP.Productos.filter((p) => Number(p.status) === 1).map((p) => Number(p.subtotalConDescuento)),
  leidoE.lineas.filter((l) => l.valida).map((l) => Number(l.totalSinIva)),
);
comparar(
  'IVA de cada fila',
  leidoP.Productos.filter((p) => Number(p.status) === 1).map((p) => Number(p.valorImpuesto)),
  leidoE.lineas.filter((l) => l.valida).map((l) => Number(l.totalIva)),
  'el ERP clásico calcula el IVA sobre el total de la línea; erp-node por unidad redondeado a 2, como al agregar la línea a mano (saveNewLine): 185,18 contra 185,19',
);

console.log('\n2. Guardar');
const guardadoP = php({
  funcion: 'cargue:guardar',
  cuerpo: {
    remisionHeader: { receptor: leidoP.Receptor, remision: leidoP.RemisionInfo },
    items: leidoP.Productos,
  },
}) as { status: number; id_remision?: number; ref_remision?: string };
const guardadoE = await cargue.guardar(admin, todo, archivo, { idCondicion: '3' });
comparar('se guardó', guardadoP.status === 200, guardadoE.id > 0);
const cab = async (d: Pool, id: number) =>
  (
    await q(
      d,
      `SELECT fk_soc, DATE_FORMAT(datef, '%Y-%m-%d') AS fecha, entity, fk_statut,
              fk_user_author, CAST(total_ht AS DECIMAL(24,2)) AS ht
         FROM llx_integros_remision WHERE rowid = ?`,
      [id],
    )
  )[0];
comparar(
  'cabecera: cliente, fecha, entidad, borrador, autor y total sin IVA',
  await cab(dbP, Number(guardadoP.id_remision)),
  await cab(dbE, guardadoE.id),
);
const ref = async (d: Pool, id: number) =>
  (
    await q(d, 'SELECT ref, fk_cond_reglement AS cond FROM llx_integros_remision WHERE rowid = ?', [
      id,
    ])
  )[0];
comparar(
  'referencia y condición de pago',
  await ref(dbP, Number(guardadoP.id_remision)),
  await ref(dbE, guardadoE.id),
  'el ERP clásico deja «PROVn» (sin paréntesis) y la condición por defecto de la tabla, sin elegirla; erp-node «(PROVn)» como todo borrador, con la condición elegida',
);
const det = async (d: Pool, id: number) =>
  q(
    d,
    `SELECT fk_product, CAST(qty AS DECIMAL(24,8)) AS qty,
            CAST(remise_percent AS DECIMAL(24,8)) AS descuento, CAST(tva_tx AS DECIMAL(10,4)) AS iva
       FROM llx_integros_remisiondet WHERE fk_remision = ? ORDER BY rowid`,
    [id],
  );
comparar(
  'líneas: producto, cantidad, descuento e impuesto',
  await det(dbP, Number(guardadoP.id_remision)),
  await det(dbE, guardadoE.id),
);
// El cargue del ERP clásico deja el valor bruto en `price`; erp-node, como saveNewLine (la línea
// agregada a mano en el ERP clásico, que no llena `price`), en `subprice`.
comparar(
  'valor bruto de cada línea',
  (
    await q(
      dbP,
      'SELECT CAST(price AS DECIMAL(24,8)) AS v FROM llx_integros_remisiondet WHERE fk_remision = ? ORDER BY rowid',
      [Number(guardadoP.id_remision)],
    )
  ).map((f) => f.v),
  (
    await q(
      dbE,
      'SELECT CAST(subprice AS DECIMAL(24,8)) AS v FROM llx_integros_remisiondet WHERE fk_remision = ? ORDER BY rowid',
      [guardadoE.id],
    )
  ).map((f) => f.v),
);
const importes = async (d: Pool, id: number) =>
  q(
    d,
    `SELECT CAST(subprice AS DECIMAL(24,2)) AS unitario, CAST(total_ht AS DECIMAL(24,2)) AS ht,
            CAST(total_ttc AS DECIMAL(24,2)) AS ttc
       FROM llx_integros_remisiondet WHERE fk_remision = ? ORDER BY rowid`,
    [id],
  );
comparar(
  'líneas: precio unitario y totales',
  await importes(dbP, Number(guardadoP.id_remision)),
  await importes(dbE, guardadoE.id),
  'el ERP clásico guarda como precio unitario el subtotal de la línea y deja sin total sin IVA ni total',
);

console.log('\n3. Sin cliente');
await dbP.query("UPDATE llx_societe SET siren = 'OTRO' WHERE rowid = ?", [CLIENTE]);
await dbE.query("UPDATE llx_societe SET siren = 'OTRO' WHERE rowid = ?", [CLIENTE]);
const sinP = php({
  funcion: 'cargue:guardar',
  cuerpo: {
    remisionHeader: { receptor: leidoP.Receptor, remision: leidoP.RemisionInfo },
    items: leidoP.Productos,
  },
}) as { status: number };
const sinE = await cargue.guardar(admin, todo, archivo, { idCondicion: '3' }).then(
  () => 'guardada',
  () => 'rechazada',
);
comparar('rechaza un cliente que no existe', sinP.status === 200 ? 'guardada' : 'rechazada', sinE);

console.log(`\n${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas`);
await dbP.end();
await dbE.end();
await dbServicios.end();
process.exit(diferencias ? 1 : 0);
