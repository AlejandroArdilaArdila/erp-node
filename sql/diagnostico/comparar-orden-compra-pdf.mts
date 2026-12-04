/**
 * Comparador del PDF de la orden de compra: integros (pdf_orden_compra_simple, con
 * php/orden-compra-pdf-copia.php: empresa, caja Para/Nit/Fecha, moneda, filas, totales y
 * observaciones antes de dibujar) contra erp-node (OrdenesCompraPdfService.datos +
 * contenidoOrdenCompra), los dos sobre la MISMA copia de mercaboy. Crea órdenes con descuento por
 * línea, tres tarifas de IVA, descripciones en HTML, condición y modo de pago (con y sin
 * traducción), proyecto, cuenta bancaria y notas con variables. Genera además el PDF de cada una
 * para revisarlo. ESPERADA: el descuento global de erp-node va en las observaciones (integros no
 * lo tiene).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-orden-compra-pdf.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { readFileSync, rmSync, mkdirSync, writeFileSync } = await import('node:fs');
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
const { MovimientosStockRepositorio } =
  await import('../../libs/domain/src/inventario/movimientos-stock.repositorio.js');
const { MovimientosStockService } =
  await import('../../libs/domain/src/inventario/movimientos-stock.service.js');
const { DocumentosRepositorio } =
  await import('../../libs/domain/src/documentos/documentos.repositorio.js');
const { DocumentosService } =
  await import('../../libs/domain/src/documentos/documentos.service.js');
const { AlcanceComprasService } =
  await import('../../libs/domain/src/compras/alcance-compras.service.js');
const { OrdenesCompraRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra.repositorio.js');
const { OrdenesCompraService } =
  await import('../../libs/domain/src/compras/ordenes-compra.service.js');
const { OrdenesCompraEdicionRepositorio } =
  await import('../../libs/domain/src/compras/ordenes-compra-edicion.repositorio.js');
const { OrdenesCompraEdicionService } =
  await import('../../libs/domain/src/compras/ordenes-compra-edicion.service.js');
const { OrdenesCompraPdfService } =
  await import('../../libs/domain/src/compras/ordenes-compra-pdf.service.js');
const { contenidoOrdenCompra, dibujarOrdenCompra } =
  await import('../../libs/domain/src/compras/orden-compra-pdf.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { Reloj } = await import('../../libs/shared/src/tiempo/reloj.js');

const env = process.env;
const COPIA = 'mercaboy_prueba_ocpdf';
const DOCS = join(tmpdir(), 'documentos-prueba-ocpdf');
const SALIDA = join(tmpdir(), 'pdf-prueba-ocpdf');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS, SALIDA]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const volcado = join(tmpdir(), `ocpdf-${process.pid}.sql`);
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
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], {
  env: mysqlEnv,
});
rmSync(volcado);
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    COPIA,
    '-e',
    readFileSync('sql/2026-12-04_ordenes-compra-linea.sql', 'utf8')
      .split('\n')
      .filter((l) => !l.startsWith('GRANT'))
      .join('\n'),
  ],
  { env: mysqlEnv },
);

const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: COPIA,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  timezone: 'local',
});
type Fila = Record<string, unknown>;
const q = async (s: string, p: unknown[] = []) =>
  ((await pool.query(s, p)) as unknown as [Fila[]])[0];
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(db), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
const transacciones = new TransaccionesLegado(db, pool as never);
const reloj = new Reloj();
const almacenes = new AlmacenesService(new AlmacenesRepositorio(db));
const alcances = new AlcanceComprasService(constantes, almacenes);
// Documentos reales (solo lectura): para el logo del PDF.
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? env.DOL_DOCUMENTS_ROOT : env[k]),
} as never);
const documentos = new DocumentosService(
  new DocumentosRepositorio(db),
  transacciones,
  constantes,
  new AppConfig({ get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? DOCS : env[k]) } as never),
  reloj,
);
const ordenesRepo = new OrdenesCompraRepositorio(db);
const ordenes = new OrdenesCompraService(ordenesRepo, constantes, alcances, documentos);
const edicion = new OrdenesCompraEdicionService(
  new OrdenesCompraEdicionRepositorio(),
  ordenesRepo,
  transacciones,
  constantes,
  alcances,
  almacenes,
  new MovimientosStockService(new MovimientosStockRepositorio()),
  documentos,
  reloj,
);
const pdfs = new OrdenesCompraPdfService(ordenes, ordenesRepo, constantes, config);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todo = () => true;

// ── Datos de la copia ──
const id = async (s: string, p: unknown[] = []) => Number((await q(s, p))[0]?.id ?? 0);
const cond30 = await id("SELECT rowid AS id FROM llx_c_payment_term WHERE code = '30D'");
const condRecep = await id("SELECT rowid AS id FROM llx_c_payment_term WHERE code = 'RECEP'");
const modoLiq = await id("SELECT id FROM llx_c_paiement WHERE code = 'LIQ'");
const modoDav = await id("SELECT id FROM llx_c_paiement WHERE code = 'DAV'");
const cuenta = await id(
  "SELECT rowid AS id FROM llx_bank_account WHERE number <> '' ORDER BY rowid LIMIT 1",
);
const producto = async (iva: string) =>
  id(
    'SELECT MIN(rowid) AS id FROM llx_product WHERE tobuy = 1 AND fk_product_type = 0 AND tva_tx = ?',
    [iva],
  );
const [p0, p5, p19] = [await producto('0'), await producto('5'), await producto('19')];
await q(
  `INSERT INTO llx_projet (ref, title, fk_soc, entity, fk_statut, public, datec, fk_user_creat)
   VALUES ('PJ2612-0001', 'Remodelación sede norte', NULL, 1, 1, 1, NOW(), 1)`,
);
const proyecto = await id("SELECT rowid AS id FROM llx_projet WHERE ref = 'PJ2612-0001'");

interface Caso {
  nombre: string;
  cabecera: Record<string, unknown>;
  lineas: Array<Record<string, unknown>>;
  sql?: string;
  esperada?: string;
}
const CASOS: Caso[] = [
  {
    nombre: 'tres tarifas de IVA, descuento por línea, descripción HTML, nota con variables',
    cabecera: {
      idProveedor: 141,
      refProveedor: 'COT-881',
      entrega: '2026-12-20',
      condicionPago: cond30,
      modoPago: modoLiq,
      notaPublica:
        '<p>Entregar en bodega <strong>principal</strong> &amp; avisar.</p><p>Pago: __METODO_PAGO__</p><p>Envío: __METODO_ENVIO__</p>',
    },
    lineas: [
      { idProducto: p19, cantidad: '12', precio: '6200', descuento: '10' },
      {
        idProducto: p5,
        cantidad: '2.5',
        precio: '1999.99',
        descripcion: 'Caja x 12<br>Marca Ñandú',
      },
      { idProducto: p0, cantidad: '3', precio: '11900', precioIncluyeIva: true, iva: '0' },
    ],
  },
  {
    nombre: 'sin condiciones, nota de texto plano, sin líneas',
    cabecera: { idProveedor: 140, notaPublica: 'Línea 1\nLínea 2\n\n\n\nLínea 3' },
    lineas: [],
  },
  {
    nombre: 'la nota usa __CONDICION_PAGO__ (no se repite); modo sin traducción (Daviplata)',
    cabecera: {
      idProveedor: 137,
      condicionPago: condRecep,
      modoPago: modoDav,
      notaPublica: 'Condición: __CONDICION_PAGO__. Cuenta: __CUENTA_BANCARIA__',
    },
    lineas: [{ idProducto: p19, cantidad: '1', precio: '100.5' }],
  },
  {
    nombre: 'proyecto y cuenta bancaria',
    cabecera: { idProveedor: 141, notaPublica: '<p>Cuenta __CUENTA_BANCARIA__</p>' },
    lineas: [{ idProducto: p5, cantidad: '7', precio: '333.33', descuento: '3.5' }],
    sql: `UPDATE llx_commande_fournisseur SET fk_projet = ${proyecto}, fk_account = ${cuenta} WHERE rowid = ?`,
  },
  {
    nombre: 'descuento global (erp-node)',
    cabecera: {
      idProveedor: 141,
      idLinea: null,
      descuentoGlobal: '5',
      notaPublica: 'Descuento por volumen',
    },
    lineas: [{ idProducto: p19, cantidad: '1', precio: '1000' }],
    esperada: 'erp-node agrega el descuento global informativo en las observaciones',
  },
];

function php(idOrden: number) {
  const r = spawnSync('php83', ['sql/diagnostico/php/orden-compra-pdf-copia.php'], {
    env: { ...env, COPIA, DOCUMENTOS: DOCS, ENTRADA: JSON.stringify({ id: idOrden }) },
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    error?: string;
    contenido?: unknown;
  };
  if (!s.ok) throw new Error(`PHP: ${s.error ?? ''}`);
  return s.contenido;
}

let diferencias = 0;
for (const [i, c] of CASOS.entries()) {
  const creada = await edicion.crear(admin, { ...c.cabecera, lineas: [] }, todo);
  for (const l of c.lineas) await edicion.agregarLinea(admin, creada.id, l, todo);
  if (c.sql) await q(c.sql, [creada.id]);
  const { datos, opciones } = await pdfs.datos(admin, creada.id, todo);
  const erp = contenidoOrdenCompra(datos);
  writeFileSync(join(SALIDA, `caso-${i + 1}.pdf`), await dibujarOrdenCompra(erp, datos, opciones));
  const integros = php(creada.id) as typeof erp;
  const campos = ['empresa', 'caja', 'moneda', 'filas', 'totales', 'observaciones'] as const;
  const distintos = campos.filter((k) => JSON.stringify(erp[k]) !== JSON.stringify(integros[k]));
  // Corrección: integros junta en una línea los saltos de la descripción de la línea
  // (dol_string_nohtmltag con removelinefeed); erp-node los conserva.
  const unaLinea = (filas: string[][]) =>
    filas.map((f) =>
      f.map((celda, j) =>
        j === 1
          ? celda.replace(
              /^([^\n]*\n)([\s\S]*)$/,
              (_, a: string, b: string) => a + b.replace(/\s*\n\s*/g, ' '),
            )
          : celda,
      ),
    );
  const soloSaltos =
    distintos.length === 1 &&
    distintos[0] === 'filas' &&
    JSON.stringify(unaLinea(erp.filas)) === JSON.stringify(integros.filas);
  const esperada =
    c.esperada ??
    (soloSaltos ? 'erp-node conserva los saltos de línea de la descripción' : undefined);
  const marca = distintos.length === 0 ? 'igual    ' : esperada ? 'ESPERADA ' : 'DIFERENTE';
  if (distintos.length && !esperada) diferencias++;
  console.log(`${marca} ${c.nombre}${esperada && distintos.length ? ` — ${esperada}` : ''}`);
  for (const k of distintos) {
    console.log(
      `    ${k}\n      PHP ${JSON.stringify(integros[k])}\n      ERP ${JSON.stringify(erp[k])}`,
    );
  }
}

console.log(`\nPDF de cada caso en ${SALIDA}`);
console.log(diferencias === 0 ? 'Cero diferencias.' : `${diferencias} diferencias.`);
await pool.end();
execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], { env: mysqlEnv });
process.exit(diferencias === 0 ? 0 : 1);
