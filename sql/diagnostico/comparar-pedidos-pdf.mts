/**
 * Comparador del PDF del pedido de venta (Pedidos PD3b): integros (pdf_orden_venta_simple, con
 * php/pedidos-pdf-copia.php: empresa, número, fechas, cliente, filas, totales, valor en letras,
 * forma y medio de pago, observaciones y menciones antes de dibujar) contra erp-node
 * (PedidosPdfService.datos + contenidoPedido, con los permisos de producción), los dos sobre la
 * MISMA copia del banco de capturas. Dolibarr crea los pedidos: tres tarifas de IVA, descuento,
 * descripción HTML, línea libre de servicio, regalo de promoción, entrega, proyecto, nota con
 * variables, borrador sin líneas, medio sin traducción. Compara además valorEnLetras con una lista
 * de montos y genera el PDF de cada caso para revisarlo. Al terminar borra la copia.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-pedidos-pdf.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { mkdirSync, rmSync, writeFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConstantesRepositorio } =
  await import('../../libs/domain/src/configuracion/constantes.repositorio.js');
const { ConstantesService } =
  await import('../../libs/domain/src/configuracion/constantes.service.js');
const { PedidosWebRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-web.repositorio.js');
const { PedidosWebService } = await import('../../libs/domain/src/pedidos/pedidos-web.service.js');
const { PedidoPdfRepositorio } =
  await import('../../libs/domain/src/pedidos/pedido-pdf.repositorio.js');
const { PedidosPdfService } = await import('../../libs/domain/src/pedidos/pedidos-pdf.service.js');
const { contenidoPedido, dibujarPedido, valorEnLetras } =
  await import('../../libs/domain/src/pedidos/pedido-pdf.js');
const { Decimal } = await import('../../libs/shared/src/dinero/decimal.js');
const { AppConfig } = await import('../../libs/shared/src/config/app-config.js');
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');

const env = process.env;
const ORIGEN = 'mercaboy_prueba_capturas';
const COPIA = 'mercaboy_prueba_pedpdf';
const DOCS = join(tmpdir(), 'documentos-prueba-pedpdf');
const SALIDA = join(tmpdir(), 'pdf-prueba-pedpdf');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
for (const d of [DOCS, SALIDA]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
let limitado: { usuario: string; clave: string } | null = null;
// La copia ocupa espacio en el disco: se borra siempre al salir.
process.on('exit', () => {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
    env: mysqlEnv,
  });
  if (limitado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  rmSync(DOCS, { recursive: true, force: true });
});

const volcado = join(tmpdir(), `pedpdf-${process.pid}.sql`);
execFileSync(
  'sh',
  [
    '-c',
    `mysqldump ${mysqlArgs.join(' ')} --single-transaction --routines --triggers --set-gtid-purged=OFF ${ORIGEN} > ${volcado}`,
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

const conexion = (usuario = env.LEGACY_DB_USER, clave = env.LEGACY_DB_PASSWORD) =>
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
type Fila = Record<string, unknown>;
const raiz = conexion();
const q = async (s: string, p: unknown[] = []) =>
  ((await raiz.query(s, p)) as unknown as [Fila[]])[0];
const id = async (s: string, p: unknown[] = []) => Number((await q(s, p))[0]?.id ?? 0);

// ── Datos de partida ──
await q(
  `INSERT INTO llx_const (name, entity, value, type, visible) VALUES
   ('LEGAL_MENTIONS', 1, 'Régimen común - No somos grandes contribuyentes\\nResolución de prueba', 'chaine', 0),
   ('ORDER_FREE_TEXT', 1, '<p>Consignar en Bancolombia ahorros 123-456.</p><p>Atiende: __FROM_NAME__ (__FROM_EMAIL__)</p>', 'chaine', 0)
   ON DUPLICATE KEY UPDATE value = VALUES(value)`,
);
const cliente = await id(
  `SELECT MIN(rowid) AS id FROM llx_societe
   WHERE client IN (1, 3) AND status = 1 AND town REGEXP '^[0-9]+$' AND phone <> '' AND address <> ''`,
);
const cliente2 = await id(
  'SELECT MIN(rowid) AS id FROM llx_societe WHERE client IN (1, 3) AND status = 1 AND rowid <> ?',
  [cliente],
);
const cond30 = await id("SELECT rowid AS id FROM llx_c_payment_term WHERE code = '30D'");
const condRecep = await id("SELECT rowid AS id FROM llx_c_payment_term WHERE code = 'RECEP'");
const modoLiq = await id("SELECT id FROM llx_c_paiement WHERE code = 'LIQ'");
const modoDav = await id("SELECT id FROM llx_c_paiement WHERE code = 'DAV'");
const producto = async (iva: string) =>
  id(
    'SELECT MIN(rowid) AS id FROM llx_product WHERE tosell = 1 AND fk_product_type = 0 AND tva_tx = ?',
    [iva],
  );
const [p0, p5, p19] = [await producto('0'), await producto('5'), await producto('19')];
await q(
  `INSERT INTO llx_projet (ref, title, fk_soc, entity, fk_statut, public, datec, fk_user_creat)
   VALUES ('PJ2612-0091', 'Dotación sede norte', NULL, 1, 1, 1, NOW(), 1)`,
);
const proyecto = await id("SELECT rowid AS id FROM llx_projet WHERE ref = 'PJ2612-0091'");

interface Caso {
  nombre: string;
  datos: Record<string, unknown>;
}
const CASOS: Caso[] = [
  {
    nombre: 'validado: tres tarifas, descuento, HTML, servicio libre, regalo, entrega, proyecto',
    datos: {
      cliente,
      fecha: '2026-12-09',
      entrega: '2026-12-20',
      refCliente: 'OC-7781',
      condicion: cond30,
      modo: modoLiq,
      proyecto,
      nota: '<p>Entregar en bodega <strong>principal</strong> &amp; avisar.</p><p>Pago: __METODO_PAGO__</p>',
      validar: true,
      lineas: [
        { producto: p19, cantidad: '12', precio: '6200', descuento: '10' },
        {
          producto: p5,
          cantidad: '2.5',
          precio: '1999.99',
          descripcion: 'Caja x 12<br>Marca Ñandú',
        },
        { producto: p0, cantidad: '3', precio: '11900', iva: '0' },
        {
          descripcion: 'Instalación y puesta en marcha',
          etiqueta: 'Servicio técnico',
          cantidad: '1.5',
          precio: '12345.678',
          iva: '19',
          tipo: 1,
        },
        { producto: p19, cantidad: '1', precio: '0', especial: 99 },
      ],
    },
  },
  {
    nombre: 'borrador sin líneas ni condiciones',
    datos: { cliente: cliente2, fecha: '2026-12-10', lineas: [] },
  },
  {
    nombre: 'la nota usa __REF_CLIENTE__ y __PROYECTO__; medio sin traducción (Daviplata)',
    datos: {
      cliente,
      fecha: '2026-11-30',
      refCliente: 'REF-55',
      condicion: condRecep,
      modo: modoDav,
      proyecto,
      nota: 'Pedido __REF_CLIENTE__ del proyecto __PROYECTO__\nLínea 2\n\n\n\nLínea 3',
      validar: true,
      lineas: [{ producto: p19, cantidad: '1000', precio: '1001.01' }],
    },
  },
];

function php(entrada: unknown): Record<string, unknown> {
  const r = spawnSync(
    'php83',
    [
      '-d',
      'date.timezone=America/Bogota',
      '-d',
      'error_reporting=0',
      'sql/diagnostico/php/pedidos-pdf-copia.php',
    ],
    { env: { ...env, COPIA, DOCUMENTOS: DOCS, ENTRADA: JSON.stringify(entrada) } },
  );
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as Record<
    string,
    unknown
  >;
  if (!s.ok) throw new Error(`PHP: ${String(s.error)}`);
  return s;
}

const ids = php({ op: 'sembrar', casos: CASOS.map((c) => c.datos) }).ids as number[];

limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
const pool = conexion(limitado.usuario, limitado.clave);
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const constantes = new ConstantesService(new ConstantesRepositorio(db), {
  dolibarrInstanceKey: env.DOLIBARR_INSTANCE_KEY ?? '',
} as never);
// Documentos reales (solo lectura): para el logo del PDF.
const config = new AppConfig({
  get: (k: string) => (k === 'DOL_DOCUMENTS_ROOT' ? env.DOL_DOCUMENTS_ROOT : env[k]),
} as never);
const pdfs = new PedidosPdfService(
  new PedidosWebService(new PedidosWebRepositorio(db)),
  new PedidoPdfRepositorio(db),
  constantes,
  config,
);
const admin = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 } as never;
const todo = () => true;

let diferencias = 0;
let iguales = 0;
let esperadas = 0;
const campos = [
  'titulo',
  'numero',
  'empresa',
  'fechas',
  'cliente',
  'filas',
  'totales',
  'letras',
  'forma',
  'medio',
  'observaciones',
  'menciones',
] as const;
// Corrección: integros junta en una línea los saltos de la descripción de la línea; erp-node
// los conserva.
const unaLinea = (filas: string[][]) =>
  filas.map((f) => f.map((celda, j) => (j === 2 ? celda.replace(/\s*\n\s*/g, ' ') : celda)));
for (const [i, c] of CASOS.entries()) {
  const { datos, opciones } = await pdfs.datos(admin, ids[i], todo);
  const erp = contenidoPedido(datos);
  writeFileSync(join(SALIDA, `caso-${i + 1}.pdf`), await dibujarPedido(erp, datos, opciones));
  const integros = php({ op: 'contenido', id: ids[i] }).contenido as typeof erp;
  const distintos = campos.filter((k) => JSON.stringify(erp[k]) !== JSON.stringify(integros[k]));
  const soloSaltos =
    distintos.length === 1 &&
    distintos[0] === 'filas' &&
    JSON.stringify(unaLinea(erp.filas)) === JSON.stringify(integros.filas);
  const marca = distintos.length === 0 ? 'igual    ' : soloSaltos ? 'ESPERADA ' : 'DIFERENTE';
  if (distintos.length === 0) iguales++;
  else if (soloSaltos) esperadas++;
  else diferencias++;
  console.log(
    `${marca} ${c.nombre}${soloSaltos ? ' — erp-node conserva los saltos de línea de la descripción' : ''}`,
  );
  for (const k of distintos) {
    console.log(
      `    ${k}\n      PHP ${JSON.stringify(integros[k])}\n      ERP ${JSON.stringify(erp[k])}`,
    );
  }
}

// ── Valor en letras ──
const montos = [
  '0',
  '1',
  '15.5',
  '21',
  '100',
  '101',
  '1000',
  '1001',
  '21000',
  '100000',
  '101000',
  '1000000',
  '1000001',
  '2500000.64',
  '21000000',
  '101000000',
  '999999999.99',
  '1000000000000',
  '1234567.01',
];
const letrasPhp = php({ op: 'letras', montos }).letras as string[];
montos.forEach((m, i) => {
  const erp = valorEnLetras(Decimal.desdeTexto(m));
  if (erp === letrasPhp[i]) iguales++;
  else if (/(billón|billones)$/u.test(letrasPhp[i].replace(/ pesos m\/cte.*$/, ''))) {
    esperadas++;
    console.log(
      `ESPERADA  letras ${m} — «de pesos» tras billón\n      PHP ${letrasPhp[i]}\n      ERP ${erp}`,
    );
  } else {
    diferencias++;
    console.log(`DIFERENTE letras ${m}\n      PHP ${letrasPhp[i]}\n      ERP ${erp}`);
  }
});
console.log(`valor en letras de ${montos.length} montos revisado`);

console.log(`\nPDF de cada caso en ${SALIDA}`);
console.log(`${iguales} iguales, ${diferencias} diferencias, ${esperadas} esperadas.`);
await pool.end();
await raiz.end();
process.exit(diferencias === 0 ? 0 : 1);
