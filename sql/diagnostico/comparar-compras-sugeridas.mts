/**
 * Comparador de Compras sugeridas, etapa 1 (el cálculo): integros
 * (php/compras-sugeridas-copia.php: _getComprasPendientesData y _getComprasPendientesDataPorAlmacen,
 * todas las filas) contra erp-node (ComprasSugeridasRepositorio, por páginas de 500), los dos sobre
 * la MISMA copia de mercaboy (el constructor de la API de integros recrea sus vistas en ella).
 * Compara producto a producto cada columna de la grilla, en cada período, con rango de fechas, solo
 * pendientes, por almacén (una y dos ramas), con categoría y con cada fuente de precio y tipo de
 * margen. Las correcciones (docs/pendientes-equipo.md, compras sugeridas) se marcan ESPERADA:
 *  - en camino: integros no resta lo pedido; aquí sugerencia = máx(integros − en camino, 0);
 *  - rango: integros deja por fuera el último día; a PHP se le pasa fin + 1 día (mismo resultado);
 *  - empate de mejor (o último) precio de proveedor: integros toma cualquiera; aquí el de menor id.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-compras-sugeridas.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync, spawnSync } = await import('node:child_process');
const { readFileSync, rmSync, mkdirSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ComprasSugeridasRepositorio } =
  await import('../../libs/domain/src/compras/compras-sugeridas.repositorio.js');
const { formatearFechaHora } = await import('../../libs/shared/src/tiempo/reloj.js');

type Fila = Record<string, unknown>;
type Repo = InstanceType<typeof ComprasSugeridasRepositorio>;
type Parametros = Parameters<Repo['consultar']>[0];
type FilaErp = Awaited<ReturnType<Repo['consultar']>>['filas'][number];

const env = process.env;
const COPIA = 'mercaboy_prueba_csug';
const DOCS = join(tmpdir(), 'documentos-prueba-csug');
const mysqlArgs = ['-u', env.LEGACY_DB_USER ?? '', '-h', 'localhost'];
const mysqlEnv = { ...env, MYSQL_PWD: env.LEGACY_DB_PASSWORD ?? '' };
rmSync(DOCS, { recursive: true, force: true });
mkdirSync(DOCS, { recursive: true });
const volcado = join(tmpdir(), `csug-${process.pid}.sql`);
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
// Tabla propia de líneas (categorías de proveedor en productos): erp-node la consulta al filtrar
// por categoría de proveedor. Vacía, el resultado debe ser igual al de integros.
execFileSync(
  'mysql',
  [
    ...mysqlArgs,
    COPIA,
    '-e',
    readFileSync('sql/2026-12-04_categorias-proveedor-producto.sql', 'utf8')
      .split('\n')
      .filter((l) => !l.startsWith('GRANT'))
      .join('\n'),
  ],
  { env: mysqlEnv },
);
// Mercaboy ya tiene productos marcados con líneas (p. ej. PRUEBA): se vacían en la copia para que el
// filtro por categoría de proveedor sea el de integros (lo marcado suma productos a propósito).
execFileSync(
  'mysql',
  [...mysqlArgs, COPIA, '-e', 'DELETE FROM llx_erp_categorie_proveedor_producto'],
  {
    env: mysqlEnv,
  },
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
const q = async (s: string, p: unknown[] = []) =>
  ((await pool.query(s, p)) as unknown as [Fila[]])[0];
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const repo = new ComprasSugeridasRepositorio(db);
const estructura = await repo.estructura();

const [{ ahoraMysql }] = (await q(
  "SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS ahoraMysql",
)) as Array<{ ahoraMysql: string }>;
const ahoraNode = formatearFechaHora(new Date());
console.log(`NOW() de MySQL ${ahoraMysql} · hora local de Node ${ahoraNode}`);

/** Productos con empate en el mejor precio neto o en la última fecha de precio de proveedor. */
const empates = new Set(
  (
    await q(`SELECT fk_product FROM (
      SELECT fk_product, unitprice * (1 - COALESCE(remise_percent, 0) / 100) AS neto,
             MIN(unitprice * (1 - COALESCE(remise_percent, 0) / 100)) OVER (PARTITION BY fk_product) AS minimo
      FROM llx_product_fournisseur_price WHERE unitprice > 0) x
    WHERE neto = minimo GROUP BY fk_product HAVING COUNT(*) > 1
    UNION SELECT fk_product FROM llx_product_fournisseur_price p
      WHERE datec = (SELECT MAX(datec) FROM llx_product_fournisseur_price p2 WHERE p2.fk_product = p.fk_product)
      GROUP BY fk_product HAVING COUNT(*) > 1`)
  ).map((f) => Number(f.fk_product)),
);

function php(entrada: object): Fila[] {
  const r = spawnSync('php83', ['sql/diagnostico/php/compras-sugeridas-copia.php'], {
    env: { ...env, COPIA, DOCUMENTOS: DOCS, ENTRADA: JSON.stringify(entrada) },
    maxBuffer: 512 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`PHP: ${r.stderr.toString()}`);
  const s = JSON.parse(r.stdout.toString().trim().split('\n').pop() ?? '{}') as {
    ok: boolean;
    error?: string;
    filas?: Fila[];
  };
  if (!s.ok) throw new Error(`PHP: ${s.error ?? ''}`);
  return s.filas ?? [];
}

async function erp(p: Parametros): Promise<{ filas: FilaErp[]; total: number }> {
  const filas: FilaErp[] = [];
  let total = 0;
  for (let desde = 0; ; desde += 500) {
    const r = await repo.consultar(p, { desde, cantidad: 500, orden: null, filtros: [] });
    filas.push(...r.filas);
    total = r.total;
    if (r.filas.length < 500) break;
  }
  return { filas, total };
}

const URG: Record<string, string> = {
  Quiebre: 'quiebre',
  Critico: 'critico',
  Alerta: 'alerta',
  OK: 'ok',
  'Sin historia': 'sin_historia',
};
const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const igualNum = (a: unknown, b: unknown, tol = 1e-6) => {
  const x = num(a);
  const y = num(b);
  if (x === null || y === null) return x === y;
  return Math.abs(x - y) <= tol * Math.max(1, Math.abs(x), Math.abs(y));
};

let diferencias = 0;
let esperadas = 0;

async function caso(nombre: string, entradaPhp: object, p: Parametros): Promise<void> {
  const t0 = Date.now();
  const filasPhp = php(entradaPhp);
  const t1 = Date.now();
  const { filas: filasErp, total } = await erp(p);
  const t2 = Date.now();
  const clave = (id: unknown, alm: unknown) => `${Number(id)}:${Number(alm ?? 0)}`;
  const porPhp = new Map(filasPhp.map((f) => [clave(f.rowid, f.fk_almacen), f]));
  const porErp = new Map(filasErp.map((f) => [clave(f.id, f.idAlmacen), f]));
  const malas: string[] = [];
  let esperadasCaso = 0;
  if (total !== filasErp.length) malas.push(`total ${total} ≠ filas ${filasErp.length}`);
  for (const k of porPhp.keys()) if (!porErp.has(k)) malas.push(`${k}: solo en integros`);
  for (const k of porErp.keys()) if (!porPhp.has(k)) malas.push(`${k}: solo en erp-node`);
  for (const [k, a] of porPhp) {
    const b = porErp.get(k);
    if (!b) continue;
    const empate = empates.has(b.id);
    const camino = Number(b.enCamino);
    const pares: Array<[string, unknown, unknown, boolean?]> = [
      ['ref', a.codigo_producto, b.ref],
      ['proveedor', Number(a.proveedor_id) || null, b.idProveedor, empate],
      ['precioCompra', a.precio_compra, b.precioCompra, empate],
      ['precioBase', a.precio_compra_base, b.precioBase, empate],
      ['descuento', a.precio_compra_remise, b.descuento, empate],
      ['especiales', a.precio_compra_especiales, b.especiales, empate],
      ['precioMostrado', a.precio_compra_iva, b.precioMostrado, empate],
      ['iva', a.iva_compra, b.iva],
      ['precioVenta', a.precio_venta, b.precioVenta],
      ['margen', a.margen_ganancia, b.margen, empate],
      ['urgencia', URG[String(a.urgencia)] ?? a.urgencia, b.urgencia],
      ['diasStock', a.dias_stock_disponible, b.diasStock],
      ['stock', a.stock_actual, Math.trunc(Number(b.stock))],
      ['ventasTotales', a.ventas_totales_periodo, b.ventasTotales],
      ['promedioPeriodo', a.promedio_ventas_periodo, b.promedioPeriodo],
      ['promedioMensual', a.promedio_mensual_periodo, b.promedioMensual],
      ['stockSugerido', a.stock_sugerido, b.stockSugerido],
      ['stockDeseado', a.stock_deseado, Math.trunc(Number(b.stockDeseado))],
      ['tendencia', String(a.tendencia).toLowerCase(), b.tendencia],
      ['formula', a.formula_tipo || null, b.formula],
      ['ultimaVenta', a.ultima_venta, b.ultimaVenta],
      ['diasSinVenta', a.dias_sin_venta, b.diasSinVenta],
      ['ultimoPrecio', a.ultimo_precio_compra, b.ultimoPrecio, empate],
      ['ultimoProveedor', a.ultimo_proveedor || null, b.ultimoProveedor, empate],
    ];
    for (const [campo, x, y, puedeEmpatar] of pares) {
      const numerico = (v: unknown) =>
        typeof v === 'number' || (typeof v === 'string' && v !== '' && Number.isFinite(Number(v)));
      const iguales = numerico(x) && numerico(y) ? igualNum(x, y) : (x ?? null) === (y ?? null);
      if (iguales) continue;
      if (puedeEmpatar) {
        esperadasCaso++;
        continue;
      }
      malas.push(`${k} ${campo}: integros ${JSON.stringify(x)} · erp ${JSON.stringify(y)}`);
    }
    // Proyección (etapa 3d, Excel por proveedor): cuadra con la sugerencia.
    const desdeProyeccion = Math.max(
      Number(b.proyeccion) - Number(b.stock) - Number(b.enCamino),
      0,
    );
    if (!igualNum(desdeProyeccion, b.sugerencia)) {
      malas.push(
        `${k} proyección ${b.proyeccion} − stock ${b.stock} − en camino ${b.enCamino} ≠ sugerencia ${b.sugerencia}`,
      );
    }
    // Sugerencia: la de integros menos lo que ya está en camino (corrección).
    const sugPhp = Number(a.sugerencia);
    const esperada = Math.max(sugPhp - camino, 0);
    const sugErp = Math.trunc(Number(b.sugerencia));
    if (sugErp !== esperada) {
      if (empate) esperadasCaso++;
      else malas.push(`${k} sugerencia: integros ${sugPhp} − en camino ${camino} · erp ${sugErp}`);
    } else if (camino > 0 && sugPhp !== sugErp) esperadasCaso++;
  }
  diferencias += malas.length;
  esperadas += esperadasCaso;
  console.log(
    `${malas.length ? '✗' : '✓'} ${nombre}: ${filasPhp.length} filas integros (${t1 - t0} ms), ` +
      `${filasErp.length} erp-node (${t2 - t1} ms), ${malas.length} diferencias, ${esperadasCaso} ESPERADAS`,
  );
  for (const m of malas.slice(0, 15)) console.log(`    ${m}`);
  if (malas.length > 15) console.log(`    … y ${malas.length - 15} más`);
}

// "Hoy" de integros sale del MySQL del servidor (UTC): erp-node calcula con la hora local. Para
// comparar el cálculo se le da a erp-node el mismo reloj (de noche en Colombia ya es otro día en UTC).
const [{ ahoraDb }] = (await q(
  "SELECT DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i:%s') AS ahoraDb",
)) as Array<{
  ahoraDb: string;
}>;
const base = (extra: Partial<Parametros> = {}): Parametros => ({
  entidad: 1,
  ahora: ahoraDb,
  periodo: { tipo: 'fijo', ventana: 56, divisor: 8, reciente: 28, critico: 7, alerta: 14 },
  ramas: [{ idAlmacen: 0, etiqueta: null, bodegas: null }],
  fuente: 'pmp',
  conIva: false,
  tipoMargen: 'rentabilidad',
  impuestos: estructura.impuestos,
  tablas: estructura.tablas,
  ocultarDescodificados: false,
  categoriasProducto: [],
  categoriasProveedor: [],
  soloPendientes: false,
  ...extra,
});
const FIJOS = {
  week: { tipo: 'fijo', ventana: 56, divisor: 8, reciente: 28, critico: 7, alerta: 14 },
  '15d': { tipo: 'fijo', ventana: 60, divisor: 4, reciente: 30, critico: 15, alerta: 30 },
  month: { tipo: 'fijo', ventana: 90, divisor: 3, reciente: 45, critico: 30, alerta: 60 },
} as const;
const usuario = 1;

for (const per of ['week', '15d', 'month'] as const) {
  await caso(
    `período ${per}`,
    { usuario, fuente: 'pmp', tipoMargen: 'rentabilidad', datos: { periodo: per } },
    base({ periodo: FIJOS[per] }),
  );
}
await caso(
  'mensual, solo pendientes',
  {
    usuario,
    fuente: 'pmp',
    tipoMargen: 'rentabilidad',
    datos: { periodo: 'month', soloPendientes: true },
  },
  base({ periodo: FIJOS.month, soloPendientes: true }),
);

// Rango del 1 de septiembre al 15 de noviembre de 2026 (76 días): a PHP, fin + 1 día.
await caso(
  'rango 2026-09-01..2026-11-15 en semanas',
  {
    usuario,
    fuente: 'pmp',
    tipoMargen: 'rentabilidad',
    datos: { periodo: 'week', fecha_inicio: '2026-09-01', fecha_fin: '2026-11-16' },
  },
  base({
    periodo: {
      tipo: 'rango',
      inicio: '2026-09-01',
      finExclusivo: '2026-11-16',
      dias: 76,
      unidad: 7,
      critico: 7,
      alerta: 14,
    },
  }),
);

const [{ alm }] = (await q(
  'SELECT MIN(rowid) AS alm FROM llx_entrepot WHERE statut = 1',
)) as Array<{ alm: number }>;
const idAlm = Number(alm);
await caso(
  `un almacén (${idAlm})`,
  {
    usuario,
    fuente: 'pmp',
    tipoMargen: 'rentabilidad',
    datos: { periodo: 'week' },
    almacenes: [{ id: idAlm, label: 'Sede', entrepots: [idAlm] }],
  },
  base({ ramas: [{ idAlmacen: idAlm, etiqueta: 'Sede', bodegas: [idAlm] }] }),
);
await caso(
  'dos ramas consolidadas',
  {
    usuario,
    fuente: 'pmp',
    tipoMargen: 'rentabilidad',
    datos: { periodo: 'week' },
    almacenes: [
      { id: idAlm, label: 'Sede', entrepots: [idAlm] },
      { id: 99999, label: 'Otra', entrepots: [99999] },
    ],
  },
  base({
    ramas: [
      { idAlmacen: idAlm, etiqueta: 'Sede', bodegas: [idAlm] },
      { idAlmacen: 99999, etiqueta: 'Otra', bodegas: [99999] },
    ],
  }),
);

const [cat] = await q(
  `SELECT fk_categorie AS id FROM llx_categorie_product GROUP BY fk_categorie ORDER BY COUNT(*) DESC LIMIT 1`,
);
if (cat) {
  const id = Number(cat.id);
  await caso(
    `categoría de producto ${id}`,
    {
      usuario,
      fuente: 'pmp',
      tipoMargen: 'rentabilidad',
      datos: { periodo: 'week', categoriaProductoId: [id] },
    },
    base({ categoriasProducto: [id] }),
  );
}

const [catProv] = await q(
  `SELECT cf.fk_categorie AS id FROM llx_categorie_fournisseur cf
   GROUP BY cf.fk_categorie ORDER BY COUNT(*) DESC LIMIT 1`,
);
if (catProv) {
  const id = Number(catProv.id);
  await caso(
    `categoría de proveedor ${id}`,
    {
      usuario,
      fuente: 'pmp',
      tipoMargen: 'rentabilidad',
      datos: { periodo: 'week', categoriaProveedorId: [id] },
    },
    base({ categoriasProveedor: [id] }),
  );
}

for (const fuente of ['ultima_factura', 'ultimo_proveedor', 'mejor_proveedor', 'costo'] as const) {
  await caso(
    `fuente ${fuente}, margen utilidad`,
    { usuario, fuente, tipoMargen: 'utilidad', datos: { periodo: 'week' } },
    base({ fuente, conIva: fuente !== 'costo', tipoMargen: 'utilidad' }),
  );
}
await caso(
  'ocultar descodificados',
  {
    usuario,
    fuente: 'pmp',
    tipoMargen: 'rentabilidad',
    ocultarDescodificados: true,
    datos: { periodo: 'week' },
  },
  base({ ocultarDescodificados: true }),
);

// Fórmulas de pedido por proveedor (etapa 3b; mercaboy no tiene ninguna): las cuatro, sembradas
// en los proveedores con más productos.
const provFormula = (await q(
  `SELECT fk_soc AS id FROM llx_product_fournisseur_price GROUP BY fk_soc ORDER BY COUNT(*) DESC LIMIT 4`,
)) as Array<{ id: number }>;
const codigos = ['x30', 'x1.5', '/4x3', '/4x2.5'];
for (const [i, p] of provFormula.entries()) {
  await q(
    `INSERT INTO llx_informes_proveedor_formula (fk_soc, formula) VALUES (${Number(p.id)}, '${codigos[i]}')
     ON DUPLICATE KEY UPDATE formula = VALUES(formula)`,
  );
}
for (const per of ['week', 'month'] as const) {
  await caso(
    `fórmulas de ${provFormula.length} proveedores, período ${per}`,
    { usuario, fuente: 'pmp', tipoMargen: 'rentabilidad', datos: { periodo: per } },
    base({ periodo: FIJOS[per] }),
  );
}
await q('DELETE FROM llx_informes_proveedor_formula');

console.log(
  diferencias === 0
    ? `\nSin diferencias (${esperadas} ESPERADAS).`
    : `\n${diferencias} diferencias (${esperadas} ESPERADAS).`,
);
await pool.end();
execFileSync('mysql', [...mysqlArgs, '-e', `DROP DATABASE IF EXISTS ${COPIA}`], { env: mysqlEnv });
process.exit(diferencias === 0 ? 0 : 1);
