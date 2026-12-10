/**
 * Comparador de Pedidos de venta (PD1, consulta): Dolibarr (php/pedidos-copia.php) crea pedidos con
 * la clase Commande en todos los estados en una COPIA del banco de capturas, y erp-node
 * (PedidosWebService, con los permisos de producción) los lee. Compara la ficha (estado,
 * facturado, totales, líneas, vínculos, datos de cabecera) y el listado (filtros por estado,
 * facturado y referencia, totales de lo filtrado). La copia sale del banco, no de producción, y se
 * borra al terminar.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-pedidos.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { mkdirSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { PedidosWebRepositorio } =
  await import('../../libs/domain/src/pedidos/pedidos-web.repositorio.js');
const { PedidosWebService } = await import('../../libs/domain/src/pedidos/pedidos-web.service.js');

const env = process.env;
const ORIGEN = 'mercaboy_prueba_capturas';
const COPIA = 'mercaboy_prueba_pedidos';
const DOCS = join(tmpdir(), 'documentos-prueba-pedidos');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
const { usuarioLimitado, borrarUsuarioLimitado } = await import('./usuario-limitado.mjs');
rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
let limitado: { usuario: string; clave: string } | null = null;
// Las copias ocupan espacio en el disco: se borran siempre al salir.
process.on('exit', () => {
  execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], {
    env: mysqlEnv,
  });
  if (limitado) borrarUsuarioLimitado(mysqlArgs, mysqlEnv, limitado.usuario);
  rmSync(DOCS, { recursive: true, force: true });
});

const volcado = join(tmpdir(), `pedidos-${process.pid}.sql`);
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
execFileSync('sh', ['-c', `mysql ${mysqlArgs.join(' ')} ${COPIA} < ${volcado}`], { env: mysqlEnv });
rmSync(volcado);

// ---------------------------------------------------------------- Dolibarr crea los pedidos
const php = spawnSync(
  'php83',
  ['-d', 'error_reporting=0', 'sql/diagnostico/php/pedidos-copia.php'],
  {
    env: { ...env, COPIA, DOCUMENTOS: DOCS, ENTRADA: JSON.stringify({ usuario: 1 }) },
    encoding: 'utf8',
  },
);
if (php.status !== 0) {
  console.error('El PHP falló:', php.stderr || php.stdout);
  process.exit(1);
}
type PedidoPhp = {
  id: number;
  ref: string;
  estado: number;
  facturado: number;
  etiqueta: string;
  refCliente: string | null;
  entrega: string | null;
  condicionPago: number | null;
  modoPago: number | null;
  notaPublica: string | null;
  notaPrivada: string | null;
  totalSinIva: string | number;
  iva: string | number;
  total: string | number;
  lineas: Array<Record<string, unknown>>;
  facturas: number[];
  presupuestos: number[];
};
const salida = JSON.parse(php.stdout.slice(php.stdout.indexOf('{'))) as {
  pedidos: Record<string, PedidoPhp>;
};

// ---------------------------------------------------------------- erp-node lee
limitado = usuarioLimitado(mysqlArgs, mysqlEnv, COPIA, []);
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: limitado.usuario,
  password: limitado.clave,
  database: COPIA,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  timezone: 'local',
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const servicio = new PedidosWebService(new PedidosWebRepositorio(db));
const actor = { id: 1, login: 'admin', nombre: 'Admin', admin: true, entity: 1 };
const todos = () => true;

const CODIGO: Record<string, number> = {
  anulado: -1,
  borrador: 0,
  validado: 1,
  en_proceso: 2,
  entregado: 3,
};
const dinero = (v: unknown) => Number(v ?? 0).toFixed(2);
const cantidad = (v: unknown) => Number(v ?? 0);

let iguales = 0;
let diferencias = 0;
const comparar = (que: string, php: unknown, erp: unknown) => {
  const a = JSON.stringify(php);
  const b = JSON.stringify(erp);
  if (a === b) iguales++;
  else {
    diferencias++;
    console.log(`DIFERENCIA ${que}\n  PHP: ${a}\n  ERP: ${b}`);
  }
};

const condiciones = new Map<number, string>();
const modos = new Map<number, string>();
for (const [k, s] of [
  [condiciones, 'SELECT rowid AS id, libelle AS t FROM llx_c_payment_term'],
  [modos, 'SELECT id, libelle AS t FROM llx_c_paiement'],
] as const) {
  const [r] = (await pool.query(s)) as unknown as [Array<{ id: number; t: string }>];
  for (const f of r) k.set(Number(f.id), f.t);
}

for (const [caso, p] of Object.entries(salida.pedidos)) {
  const e = await servicio.ficha(actor as never, p.id, todos);
  comparar(`${caso} ref`, p.ref, e.ref);
  comparar(`${caso} estado`, p.estado, CODIGO[e.estado]);
  comparar(`${caso} facturado`, p.facturado === 1, e.facturado);
  comparar(`${caso} ref. cliente`, p.refCliente || null, e.refCliente);
  comparar(`${caso} entrega`, p.entrega, e.entrega);
  comparar(
    `${caso} totales`,
    [dinero(p.totalSinIva), dinero(p.iva), dinero(p.total)],
    [e.totalSinIva, e.iva, e.total],
  );
  comparar(
    `${caso} líneas`,
    p.lineas.map((l) => [
      l.idProducto,
      cantidad(l.cantidad),
      cantidad(l.precio),
      cantidad(l.descuento),
      cantidad(l.iva),
      dinero(l.totalSinIva),
      dinero(l.totalIva),
      dinero(l.total),
    ]),
    e.lineas.map((l) => [
      l.idProducto,
      cantidad(l.cantidad),
      cantidad(l.precio),
      cantidad(l.descuento),
      cantidad(l.iva),
      l.totalSinIva,
      l.totalIva,
      l.total,
    ]),
  );
  comparar(
    `${caso} facturas`,
    p.facturas,
    e.facturas.map((x) => x.id),
  );
  comparar(
    `${caso} presupuestos`,
    p.presupuestos,
    e.presupuestos.map((x) => x.id),
  );
  comparar(`${caso} notas`, [p.notaPublica, p.notaPrivada], [e.notaPublica, e.notaPrivada]);
  // Condición y modo: erp-node muestra la traducción de Dolibarr o el texto de la tabla
  const cond = p.condicionPago ? condiciones.get(p.condicionPago) : null;
  comparar(`${caso} condición de pago (hay/no hay)`, !!cond, !!e.condicionPago);
  const modo = p.modoPago ? modos.get(p.modoPago) : null;
  comparar(`${caso} modo de pago (hay/no hay)`, !!modo, !!e.modoPago);
  console.log(
    `  ${caso.padEnd(12)} ${p.ref.padEnd(18)} PHP «${p.etiqueta}» · ERP ${e.estado}${e.facturado ? ' · facturado' : ''}`,
  );
}

// ---------------------------------------------------------------- listado
const ids = Object.values(salida.pedidos).map((p) => p.id);
const lista = async (filtros: unknown[]) =>
  servicio.consultar(actor as never, { desde: 0, cantidad: 500, filtros }, todos);
const nuestros = (r: { filas: Array<{ id: number }> }) =>
  r.filas
    .map((f) => f.id)
    .filter((id) => ids.includes(id))
    .sort((a, b) => a - b);
const esperado = (f: (p: PedidoPhp) => boolean) =>
  Object.values(salida.pedidos)
    .filter(f)
    .map((p) => p.id)
    .sort((a, b) => a - b);

comparar(
  'listado: todos',
  esperado(() => true),
  nuestros(await lista([])),
);
for (const [nombre, cod] of Object.entries(CODIGO)) {
  comparar(
    `listado: estado ${nombre}`,
    esperado((p) => p.estado === cod),
    nuestros(await lista([{ campo: 'estado', operador: 'igual', valores: [String(cod)] }])),
  );
}
comparar(
  'listado: facturados',
  esperado((p) => p.facturado === 1),
  nuestros(await lista([{ campo: 'facturado', operador: 'igual', valores: ['1'] }])),
);
const validado = salida.pedidos.validado!;
comparar(
  'listado: por ref.',
  [validado.id],
  nuestros(await lista([{ campo: 'ref', operador: 'contiene', valores: [validado.ref] }])),
);
const [suma] = (await pool.query(
  'SELECT COUNT(*) AS n, COALESCE(SUM(total_ht), 0) AS ht, COALESCE(SUM(total_ttc), 0) AS ttc FROM llx_commande',
)) as unknown as [Array<{ n: number; ht: string; ttc: string }>];
const general = await lista([]);
comparar(
  'listado: conteo y totales de lo filtrado',
  [Number(suma[0]!.n), dinero(suma[0]!.ht), dinero(suma[0]!.ttc)],
  [general.total, general.sinIva, general.conIva],
);

await pool.end();
console.log(`\n${iguales} iguales, ${diferencias} diferencias.`);
process.exit(diferencias ? 1 : 0);
