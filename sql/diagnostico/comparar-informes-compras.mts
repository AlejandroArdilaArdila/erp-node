/**
 * Prueba de SOLO LECTURA de los informes de compras de la aplicación web contra el informe REAL de
 * Dolibarr (custom/informes) sobre la misma base: mismas filas, orden, conteo y totales.
 *  - erp-node: los repositorios reales con una conexión en `SET SESSION TRANSACTION READ ONLY`
 *    (cualquier escritura falla) y las constantes de configuración simuladas en memoria.
 *  - Dolibarr: php/informe-dolibarr.php (también en solo lectura, constantes solo en memoria).
 *
 * Resumen de compras arma su agregado con TRUNCATE/INSERT en una tabla TEMPORARY, que
 * informe-dolibarr.php no deja pasar: se compara contra la MISMA consulta del original
 * (prepareTemporaryTable) agregada aquí como lo hace su PHP.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-informes-compras.mts
 */
await import('../../libs/shared/src/config/cargar-env.js');
const { execFileSync } = await import('node:child_process');
const { createPool } = await import('mysql2/promise');
const { drizzle } = await import('drizzle-orm/mysql2');
const esquema = await import('../../libs/database/src/legacy/schema/index.js');
const { ConfigInformesRepositorio } =
  await import('../../libs/domain/src/informes/costos/config-informes.repositorio.js');
const { ConfigInformesService } =
  await import('../../libs/domain/src/informes/costos/config-informes.service.js');
const { ResumenComprasRepositorio } =
  await import('../../libs/domain/src/informes/compras/resumen-compras.repositorio.js');
const { ComprasProveedorRepositorio } =
  await import('../../libs/domain/src/informes/compras/compras-proveedor.repositorio.js');
const { ComprasMensualesRepositorio, MESES_CORTOS } =
  await import('../../libs/domain/src/informes/compras/compras-mensuales.repositorio.js');
const { ComparativoComprasRepositorio } =
  await import('../../libs/domain/src/informes/compras/comparativo-compras.repositorio.js');
const { ConfigComprasRepositorio } =
  await import('../../libs/domain/src/informes/compras/config-compras.repositorio.js');
const { InformesComprasService } =
  await import('../../libs/domain/src/informes/compras/informes-compras.service.js');

const env = process.env;
const pool = createPool({
  socketPath: '/var/lib/mysql/mysql.sock',
  user: env.LEGACY_DB_USER,
  password: env.LEGACY_DB_PASSWORD,
  database: env.LEGACY_DB_NAME,
  dateStrings: true,
  decimalNumbers: false,
  supportBigNumbers: true,
  bigNumberStrings: true,
  connectionLimit: 2,
});
// Toda conexión del pool en solo lectura, antes de usarse.
pool.on('connection', (c) => {
  (c as unknown as { query: (s: string) => void }).query('SET SESSION TRANSACTION READ ONLY');
});
const [[ro]] = (await pool.query('SELECT @@SESSION.transaction_read_only AS ro')) as unknown as [
  Array<{ ro: number }>,
];
if (Number(ro?.ro) !== 1) throw new Error('La conexión no quedó en solo lectura');

const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const filas = async (s: string) => (await pool.query(s))[0] as Array<Record<string, unknown>>;

let constantes = new Map<string, string>();
/** Constantes reales de la base (Dolibarr las lee de llx_const; la entidad 1 gana sobre la 0). */
const reales = new Map(
  (
    (await pool.query(
      `SELECT name, value FROM llx_const WHERE entity IN (0, 1) ORDER BY entity ASC`,
    )) as unknown as [Array<{ name: string; value: string }>]
  )[0].map((c) => [c.name, String(c.value)]),
);
const con = (extra: Record<string, string> = {}) => new Map([...reales, ...Object.entries(extra)]);
const config = new ConfigInformesService(new ConfigInformesRepositorio(db), {
  valores: async (nombres: string[]) =>
    new Map(nombres.filter((x) => constantes.has(x)).map((x) => [x, constantes.get(x)!])),
} as never);
const servicio = new InformesComprasService(
  new ResumenComprasRepositorio(db),
  new ComprasProveedorRepositorio(db),
  new ComprasMensualesRepositorio(db),
  new ComparativoComprasRepositorio(db),
  new ConfigComprasRepositorio(db),
  config,
);

const PHP = new URL('./php/informe-dolibarr.php', import.meta.url).pathname;
function dolibarr(clase: string, metodo: string, cuerpo: unknown, consts: Record<string, string>) {
  const salida = execFileSync(
    'php83',
    [PHP, clase, metodo, JSON.stringify(cuerpo), JSON.stringify(consts)],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const linea = salida.trim().split('\n').pop() ?? '{}';
  return JSON.parse(linea) as Record<string, unknown>;
}

let fallas = 0;
let casos = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  casos++;
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
/** Igualdad numérica a 2 decimales (null = null). */
const igual = (a: unknown, b: unknown, tol = 0.0051) =>
  a === null || a === undefined || a === ''
    ? b === null || b === undefined || b === ''
    : b !== null && b !== undefined && Math.abs(Number(a) - Number(b)) < tol;

// ── Datos para los casos ──────────────────────────────────────────────────────────────────
const [rango] = await filas(
  `SELECT DATE_FORMAT(MIN(datef), '%Y-%m-%d') AS desde, DATE_FORMAT(MAX(datef), '%Y-%m-%d') AS hasta
   FROM llx_facture_fourn WHERE fk_statut IN (1, 2)`,
);
const desde = String(rango?.desde ?? '2026-01-01');
const hasta = String(rango?.hasta ?? '2026-12-31');
const anio = Number(hasta.slice(0, 4));
const [unProveedor] = await filas(
  `SELECT fk_soc AS id FROM llx_facture_fourn WHERE fk_statut IN (1, 2)
   GROUP BY fk_soc ORDER BY COUNT(*) DESC LIMIT 1`,
);
const categorias = (
  await filas(
    `SELECT cp.fk_categorie AS id, COUNT(*) n FROM llx_categorie_product cp
     JOIN llx_facture_fourn_det fd ON fd.fk_product = cp.fk_product GROUP BY cp.fk_categorie ORDER BY n DESC LIMIT 2`,
  )
).map((f) => Number(f.id));
const categoriasProveedor = (
  await filas(
    `SELECT cf.fk_categorie AS id FROM llx_categorie_fournisseur cf
     JOIN llx_facture_fourn f ON f.fk_soc = cf.fk_soc GROUP BY cf.fk_categorie LIMIT 2`,
  )
).map((f) => Number(f.id));
const [conAsociado] = await filas(
  `SELECT COUNT(*) n FROM llx_facture_fourn f JOIN llx_societe_extrafields se ON se.fk_object = f.fk_soc
   WHERE se.asociado = 1`,
);
const centros = (
  await filas(
    `SELECT DISTINCT cc.rowid AS id FROM llx_integros_centros_costos cc
     JOIN llx_entrepot_extrafields ee ON ee.fk_centro_costos = cc.rowid LIMIT 2`,
  ).catch(() => [])
).map((f) => Number(f.id));
const [sinExtrafields] = await filas(
  `SELECT COUNT(DISTINCT f.fk_soc) n FROM llx_facture_fourn f
   LEFT JOIN llx_societe_extrafields se ON se.fk_object = f.fk_soc WHERE se.rowid IS NULL`,
);
const [notasCredito] = await filas(
  `SELECT COUNT(*) n FROM llx_facture_fourn WHERE type = 2 AND fk_statut IN (1, 2)`,
);
const meses = (
  await filas(
    `SELECT DISTINCT MONTH(datef) m FROM llx_facture_fourn WHERE fk_statut IN (1, 2) AND YEAR(datef) = ${anio} ORDER BY m`,
  )
).map((f) => Number(f.m));
console.log(
  `Periodo ${desde} a ${hasta}; proveedor ${String(unProveedor?.id ?? '—')}; categorías ${categorias.join(',') || '—'}; ` +
    `categorías de proveedor ${categoriasProveedor.join(',') || '—'}; centros ${centros.join(',') || '—'}; ` +
    `facturas de asociados ${String(conAsociado?.n)}; proveedores sin extrafields ${String(sinExtrafields?.n)}; ` +
    `notas crédito ${String(notasCredito?.n)}\n`,
);

// ── Resumen de compras ────────────────────────────────────────────────────────────────────
/** La consulta de ResumencomprasApi::prepareTemporaryTable, agregada como su PHP (float). */
async function resumenOriginal(d: string, h: string, tercero?: number) {
  const r = await filas(
    `SELECT DATE_FORMAT(f.datef, '%Y') AS year, DATE_FORMAT(f.datef, '%m') AS mes, f.total_ttc AS total
     FROM llx_facture_fourn as f WHERE f.entity = 1 AND f.fk_statut IN (1, 2)
     AND NOT (f.type = 2 AND COALESCE(f.fk_facture_source, 0) IN (SELECT nc_ab.rowid FROM llx_facture_fourn nc_ab WHERE nc_ab.fk_statut = 3))
     AND f.datef >= '${d} 00:00:00' AND f.datef <= '${h} 23:59:59'
     ${tercero ? `AND f.fk_soc = ${tercero}` : ''}`,
  );
  const grupos = new Map<string, { year: number; month: number; nb: number; total: number }>();
  for (const f of r) {
    const k = `${String(f.year)}-${String(f.mes)}`;
    const g = grupos.get(k) ?? { year: Number(f.year), month: Number(f.mes), nb: 0, total: 0 };
    g.nb++;
    g.total += Number(f.total);
    grupos.set(k, g);
  }
  return [...grupos.values()]
    .map((g) => ({ ...g, average: g.total / g.nb }))
    .sort((a, b) => a.year - b.year || a.month - b.month);
}
for (const tercero of [undefined, ...(unProveedor ? [Number(unProveedor.id)] : [])]) {
  const real = await resumenOriginal(desde, hasta, tercero);
  const nuevo = await servicio.consultarResumen(1, {
    cantidad: 500,
    parametros: { fechaDesde: desde, fechaHasta: hasta, ...(tercero ? { tercero } : {}) },
  });
  const diferencias: unknown[] = [];
  if (real.length !== nuevo.total) diferencias.push({ conteo: [real.length, nuevo.total] });
  real.forEach((r, i) => {
    const n = nuevo.filas[i];
    if (
      !n ||
      n.anio !== r.year ||
      n.mes !== r.month ||
      n.cantidadFacturas !== r.nb ||
      !igual(r.total, n.total) ||
      !igual(r.average, n.promedio)
    )
      diferencias.push({ i, real: r, nuevo: n });
  });
  const suma = real.reduce((s, r) => s + r.total, 0);
  if (!igual(suma, nuevo.totales.total)) diferencias.push({ totales: [suma, nuevo.totales] });
  revisar(
    `Resumen de compras${tercero ? ` del proveedor ${tercero}` : ''} (${nuevo.total} meses)`,
    diferencias.length === 0,
    diferencias.slice(0, 5),
  );
}
{
  const real = await resumenOriginal(desde, hasta);
  const nuevo = await servicio.consultarResumen(1, {
    cantidad: 500,
    orden: { campo: 'total', descendente: true },
    parametros: { fechaDesde: desde, fechaHasta: hasta },
  });
  const esperado = [...real].sort(
    (a, b) => b.total - a.total || a.year - b.year || a.month - b.month,
  );
  revisar(
    'Resumen de compras: orden por total descendente',
    esperado.map((r) => `${r.year}-${r.month}`).join() ===
      nuevo.filas.map((f) => `${f.anio}-${f.mes}`).join(),
  );
  try {
    dolibarr('resumencompras', 'listResumenCompras', { startDate: desde, endDate: hasta }, {});
    console.log('      (el PHP real de Resumen de compras corrió: revisar si ya no usa TRUNCATE)');
  } catch {
    console.log(
      '      (el PHP real de Resumen de compras no corre en solo lectura: TRUNCATE/INSERT en su tabla temporal)',
    );
  }
}

// ── Compras por proveedor ─────────────────────────────────────────────────────────────────
interface Caso {
  nombre: string;
  consts: Record<string, string>;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
}
const base = { fechaDesde: desde, fechaHasta: hasta };
const phpBase = { startDate: desde, endDate: hasta };
const casosProveedor: Caso[] = [];
for (const precio of ['ficha', 'ultima_venta']) {
  for (const tipo of ['pct', 'valor']) {
    for (const margen of ['utilidad', 'rentabilidad']) {
      casosProveedor.push({
        nombre: `precio ${precio}, margen ${tipo}, fórmula ${margen}`,
        consts: {
          INFORMES_COMPRAS_MARGEN_PRECIO: precio,
          INFORMES_COMPRAS_MARGEN_TIPO: tipo,
          PRECIOS_TIPO_MARGEN: margen,
        },
        php: { ...phpBase, take: 1000, skip: 0 },
        nuevo: { cantidad: 500, parametros: base },
      });
    }
  }
}
casosProveedor.push(
  {
    nombre: 'orden por total descendente, página 2 de 20',
    consts: {},
    php: { ...phpBase, take: 20, skip: 20, sorted: [{ name: 'total', direction: 'descending' }] },
    nuevo: {
      desde: 20,
      cantidad: 20,
      orden: { campo: 'total', descendente: true },
      parametros: base,
    },
  },
  {
    nombre: 'orden por producto ascendente',
    consts: {},
    php: { ...phpBase, take: 1000, sorted: [{ name: 'producto', direction: 'ascending' }] },
    nuevo: { cantidad: 500, orden: { campo: 'producto', descendente: false }, parametros: base },
  },
  {
    nombre: 'orden por margen ascendente',
    consts: {},
    php: { ...phpBase, take: 1000, sorted: [{ name: 'margen', direction: 'ascending' }] },
    nuevo: { cantidad: 500, orden: { campo: 'margen', descendente: false }, parametros: base },
  },
  {
    nombre: 'filtro: producto contiene "a"',
    consts: {},
    php: {
      ...phpBase,
      take: 1000,
      where: [{ field: 'producto', operator: 'contains', value: 'a' }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'producto', operador: 'contiene', valores: ['a'] }],
      parametros: base,
    },
  },
  {
    nombre: 'filtro: total > 100000',
    consts: {},
    php: {
      ...phpBase,
      take: 1000,
      where: [{ field: 'total', operator: 'greaterthan', value: 100000 }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'total', operador: 'mayor', valores: [100000] }],
      parametros: base,
    },
  },
  {
    nombre: 'página más allá del final',
    consts: {},
    php: { ...phpBase, take: 50, skip: 9000 },
    nuevo: { desde: 9000, cantidad: 50, parametros: base },
  },
  {
    nombre: 'un solo día (el último)',
    consts: {},
    php: { startDate: hasta, endDate: hasta, take: 1000 },
    nuevo: { cantidad: 500, parametros: { fechaDesde: hasta, fechaHasta: hasta } },
  },
  {
    nombre: 'almacén por padre (INTEGROS_ALMACENES_PADRES_SUCURSALES=1)',
    consts: { INTEGROS_ALMACENES_PADRES_SUCURSALES: '1' },
    php: { ...phpBase, take: 1000 },
    nuevo: { cantidad: 500, parametros: base },
  },
  {
    nombre: 'centros de costo activos (columna centro de costo)',
    consts: { MAIN_INFO_COSTCENTER: '1' },
    php: { ...phpBase, take: 1000 },
    nuevo: { cantidad: 500, parametros: base },
  },
);
if (unProveedor) {
  casosProveedor.push({
    nombre: `un proveedor (${Number(unProveedor.id)})`,
    consts: {},
    php: { ...phpBase, take: 1000, terceroId: Number(unProveedor.id) },
    nuevo: { cantidad: 500, parametros: { ...base, tercero: Number(unProveedor.id) } },
  });
}
if (categorias.length) {
  casosProveedor.push({
    nombre: `categorías de producto (${categorias.join(',')})`,
    consts: {},
    php: { ...phpBase, take: 1000, categoriasProducto: categorias.join(',') },
    nuevo: { cantidad: 500, parametros: { ...base, categorias } },
  });
}
if (categoriasProveedor.length) {
  casosProveedor.push({
    nombre: `categorías de proveedor (${categoriasProveedor.join(',')})`,
    consts: {},
    php: { ...phpBase, take: 1000, categoriasProveedor: categoriasProveedor.join(',') },
    nuevo: { cantidad: 500, parametros: { ...base, categoriasProveedor } },
  });
}
const CAMPOS_PROV = [
  'proveedor',
  'nit',
  'referencia',
  'producto',
  'refFactura',
  'refProveedor',
  'fechaCompra',
  'almacen',
  'centroCosto',
] as const;
const NUM_PROV = [
  'cantCompra',
  'compraBruta',
  'descuento',
  'compraNeta',
  'iva',
  'total',
  'precioVenta',
  'margen',
] as const;
for (const caso of casosProveedor) {
  constantes = con(caso.consts);
  const real = dolibarr('comprasproveedor', 'listComprasProveedor', caso.php, caso.consts);
  const nuevo = await servicio.consultarComprasProveedor(1, caso.nuevo);
  const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
  const diferencias: unknown[] = [];
  if (Number(real.rowCount) !== nuevo.total)
    diferencias.push({ conteo: [real.rowCount, nuevo.total] });
  const clave = (f: Record<string, unknown>) =>
    `${String(f.idFactura)}-${String(f.idProducto)}-${String(f.idTercero)}`;
  const kReal = filasReal.map(clave);
  const kNuevo = nuevo.filas.map((f) => clave(f as unknown as Record<string, unknown>));
  if (kReal.join() !== kNuevo.join())
    diferencias.push({ orden: { real: kReal.slice(0, 5), nuevo: kNuevo.slice(0, 5) } });
  const porClave = new Map(
    nuevo.filas.map((f) => [
      clave(f as unknown as Record<string, unknown>),
      f as unknown as Record<string, unknown>,
    ]),
  );
  for (const fr of filasReal) {
    const fn = porClave.get(clave(fr));
    if (!fn) continue;
    for (const k of CAMPOS_PROV) {
      const a = k === 'fechaCompra' ? String(fr[k] ?? '').slice(0, 10) : String(fr[k] ?? '');
      if (a !== String(fn[k] ?? ''))
        diferencias.push({ fila: clave(fr), campo: k, real: fr[k], nuevo: fn[k] });
    }
    for (const k of NUM_PROV) {
      if (!igual(fr[k], fn[k]))
        diferencias.push({ fila: clave(fr), campo: k, real: fr[k], nuevo: fn[k] });
    }
    if (diferencias.length > 5) break;
  }
  revisar(
    `Compras por proveedor: ${caso.nombre} (${nuevo.total} filas)`,
    diferencias.length === 0,
    diferencias.slice(0, 6),
  );
}
// Totales: suma de todas las filas del original.
{
  constantes = con();
  const real = dolibarr(
    'comprasproveedor',
    'listComprasProveedor',
    { ...phpBase, take: 100000 },
    {},
  );
  const nuevo = await servicio.consultarComprasProveedor(1, { cantidad: 1, parametros: base });
  const suma = (k: string) =>
    (real.rowData as Array<Record<string, unknown>>).reduce((s, f) => s + Number(f[k] ?? 0), 0);
  const dif = (['compraBruta', 'compraNeta', 'iva', 'total'] as const).filter(
    (k) => !igual(suma(k), nuevo.totales[k], 0.02),
  );
  revisar('Compras por proveedor: totales = suma de las filas del original', dif.length === 0, {
    dif,
    nuevo: nuevo.totales,
  });
}

// ── Compras mensuales por proveedor ───────────────────────────────────────────────────────
const casosMensuales: Array<{
  nombre: string;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
  consts?: Record<string, string>;
}> = [
  {
    nombre: `año ${anio}, orden por defecto (total anual)`,
    php: { year: anio, take: 1000 },
    nuevo: { cantidad: 500, parametros: { anio } },
  },
  {
    nombre: 'orden por proveedor ascendente, página 1 de 3',
    php: { year: anio, take: 3, skip: 0, sorted: [{ name: 'proveedor', direction: 'ascending' }] },
    nuevo: {
      cantidad: 3,
      orden: { campo: 'proveedor', descendente: false },
      parametros: { anio },
    },
  },
  {
    nombre: 'filtro: proveedor contiene "a" (cambia el total general)',
    php: {
      year: anio,
      take: 1000,
      where: [{ field: 'proveedor', operator: 'contains', value: 'a' }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'proveedor', operador: 'contiene', valores: ['a'] }],
      parametros: { anio },
    },
  },
  {
    nombre: `año sin compras (${anio - 5})`,
    php: { year: anio - 5, take: 1000 },
    nuevo: { cantidad: 500, parametros: { anio: anio - 5 } },
  },
  {
    nombre: 'tipo de proveedor asociado',
    php: { year: anio, take: 1000, tipo_proveedor: 'asociado' },
    nuevo: { cantidad: 500, parametros: { anio, tipoProveedor: 'asociado' } },
  },
];
if (categorias.length) {
  casosMensuales.push({
    nombre: `categorías (${categorias.join(',')})`,
    php: { year: anio, take: 1000, categorias_ids: categorias },
    nuevo: { cantidad: 500, parametros: { anio, categorias } },
  });
}
if (centros.length) {
  casosMensuales.push({
    nombre: `centros de costo (${centros.join(',')})`,
    php: { year: anio, take: 1000, centros_costos_ids: centros },
    nuevo: { cantidad: 500, parametros: { anio, centrosCosto: centros } },
    consts: { MAIN_INFO_COSTCENTER: '1' },
  });
}
const MES_PHP = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];
for (const caso of casosMensuales) {
  constantes = con(caso.consts);
  const real = dolibarr(
    'comprasgeneralesproveedor',
    'listComprasProveedor',
    caso.php,
    caso.consts ?? {},
  );
  const nuevo = await servicio.consultarComprasMensuales(1, caso.nuevo);
  const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
  const diferencias: unknown[] = [];
  if (real.error) diferencias.push({ errorDolibarr: real.error });
  if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
  const idsReal = filasReal.map((f) => Number(f.proveedor_id));
  const idsNuevo = nuevo.filas.map((f) => f.idProveedor);
  if (idsReal.join() !== idsNuevo.join())
    diferencias.push({ orden: { real: idsReal.slice(0, 8), nuevo: idsNuevo.slice(0, 8) } });
  const porId = new Map(nuevo.filas.map((f) => [f.idProveedor, f]));
  for (const fr of filasReal) {
    const fn = porId.get(Number(fr.proveedor_id));
    if (!fn) continue;
    MESES_CORTOS.forEach((m, i) => {
      if (!igual(fr[`compras_${MES_PHP[i]}`], fn.meses[m]))
        diferencias.push({
          id: fr.proveedor_id,
          mes: m,
          real: fr[`compras_${MES_PHP[i]}`],
          nuevo: fn.meses[m],
        });
    });
    for (const [a, b] of [
      ['total_anual', 'totalAnual'],
      ['porcentaje_participacion', 'porcentajeParticipacion'],
      ['valor_ponderado', 'valorPonderado'],
      ['porcentaje_ponderado', 'porcentajePonderado'],
    ] as const) {
      if (!igual(fr[a], fn[b]))
        diferencias.push({ id: fr.proveedor_id, campo: b, real: fr[a], nuevo: fn[b] });
    }
    if (
      String(fr.nit ?? '') !== String(fn.nit ?? '') ||
      String(fr.proveedor ?? '') !== String(fn.proveedor ?? '')
    )
      diferencias.push({ id: fr.proveedor_id, nombre: [fr.proveedor, fn.proveedor] });
    if (diferencias.length > 5) break;
  }
  revisar(
    `Compras mensuales: ${caso.nombre} (${nuevo.total} proveedores)`,
    diferencias.length === 0,
    diferencias.slice(0, 6),
  );
}
// Filtro sobre una columna de totales: el original lo pega en el WHERE (whereFiltersSyncfusion no
// recibe los campos agregados) y MySQL rechaza el SUM() ahí; erp-node lo aplica sobre el total.
{
  constantes = con();
  let real: Record<string, unknown>;
  try {
    real = dolibarr(
      'comprasgeneralesproveedor',
      'listComprasProveedor',
      {
        year: anio,
        take: 1000,
        where: [{ field: 'total_anual', operator: 'greaterthan', value: 1 }],
      },
      {},
    );
  } catch {
    real = { error: 'el PHP falla (SUM() en el WHERE: fetch_object() sobre false, HTTP 500)' };
  }
  const nuevo = await servicio.consultarComprasMensuales(1, {
    cantidad: 500,
    filtros: [{ campo: 'totalAnual', operador: 'mayor', valores: [1] }],
    parametros: { anio },
  });
  console.log(
    `      (filtro total anual > 1: Dolibarr ${real.error ? `responde error: ${String(real.error).slice(0, 60)}` : `${String(real.count)} filas`}; erp-node ${nuevo.total} proveedores)`,
  );
}
// Totales del pie = suma de todas las filas del original.
{
  constantes = con();
  const real = dolibarr(
    'comprasgeneralesproveedor',
    'listComprasProveedor',
    { year: anio, take: 100000 },
    {},
  );
  const nuevo = await servicio.consultarComprasMensuales(1, { cantidad: 1, parametros: { anio } });
  const filasReal = real.rowData as Array<Record<string, unknown>>;
  const suma = (k: string) => filasReal.reduce((s, f) => s + Number(f[k] ?? 0), 0);
  const dif = [
    ...MESES_CORTOS.filter(
      (m, i) => !igual(suma(`compras_${MES_PHP[i]}`), nuevo.totales.meses[m], 0.02),
    ),
    ...(!igual(suma('total_anual'), nuevo.totales.totalAnual, 0.02) ? ['totalAnual'] : []),
    ...(!igual(suma('valor_ponderado'), nuevo.totales.valorPonderado, 0.02)
      ? ['valorPonderado']
      : []),
  ];
  revisar('Compras mensuales: totales = suma de las filas del original', dif.length === 0, {
    dif,
    nuevo: nuevo.totales,
  });
}

// ── Comparativo de compras año vs año ─────────────────────────────────────────────────────
const casosComparativo: Array<{
  nombre: string;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
}> = [];
for (const modo of ['producto', 'proveedor']) {
  for (const metrica of ['cantidad', 'monto']) {
    casosComparativo.push({
      nombre: `${modo}, ${metrica}, ${anio} vs ${anio - 1}, meses ${meses.join(',')}`,
      php: { modo, metrica, years: [anio, anio - 1], months: meses, take: 5000 },
      nuevo: { cantidad: 500, parametros: { modo, metrica, anios: [anio, anio - 1], meses } },
    });
  }
}
casosComparativo.push(
  {
    nombre: `un solo año (${anio}), un mes (${meses[meses.length - 1]})`,
    php: {
      modo: 'producto',
      metrica: 'monto',
      years: [anio],
      months: [meses[meses.length - 1]],
      take: 5000,
    },
    nuevo: {
      cantidad: 500,
      parametros: {
        modo: 'producto',
        metrica: 'monto',
        anios: [anio],
        meses: [meses[meses.length - 1]],
      },
    },
  },
  {
    nombre: 'orden por acumulado del año descendente, página 2 de 10',
    php: {
      modo: 'producto',
      metrica: 'cantidad',
      years: [anio],
      months: meses,
      take: 10,
      skip: 10,
      sorted: [{ name: `acum_year_${anio}`, direction: 'descending' }],
    },
    nuevo: {
      desde: 10,
      cantidad: 10,
      orden: { campo: `anio${anio}`, descendente: true },
      parametros: { modo: 'producto', metrica: 'cantidad', anios: [anio], meses },
    },
  },
  {
    nombre: 'orden por variación descendente (Nuevo primero)',
    php: {
      modo: 'proveedor',
      metrica: 'monto',
      years: [anio, anio - 1],
      months: meses,
      take: 5000,
      sorted: [{ name: 'variacion_porcentual', direction: 'descending' }],
    },
    nuevo: {
      cantidad: 500,
      orden: { campo: 'variacion', descendente: true },
      parametros: { modo: 'proveedor', metrica: 'monto', anios: [anio, anio - 1], meses },
    },
  },
  {
    nombre: 'tipo de proveedor asociado',
    php: {
      modo: 'proveedor',
      metrica: 'monto',
      years: [anio],
      months: meses,
      take: 5000,
      tipo_proveedor: 'asociado',
    },
    nuevo: {
      cantidad: 500,
      parametros: {
        modo: 'proveedor',
        metrica: 'monto',
        anios: [anio],
        meses,
        tipoProveedor: 'asociado',
      },
    },
  },
);
if (categorias.length) {
  casosComparativo.push({
    nombre: `categorías (${categorias.join(',')})`,
    php: {
      modo: 'producto',
      metrica: 'cantidad',
      years: [anio],
      months: meses,
      take: 5000,
      categorias_ids: categorias,
    },
    nuevo: {
      cantidad: 500,
      parametros: { modo: 'producto', metrica: 'cantidad', anios: [anio], meses, categorias },
    },
  });
}
constantes = con();
for (const caso of casosComparativo) {
  const real = dolibarr('comparativoComprasYvY', 'listComprasComparativo', caso.php, {});
  const nuevo = await servicio.consultarComparativo(1, caso.nuevo);
  const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
  const diferencias: unknown[] = [];
  if (real.error) diferencias.push({ errorDolibarr: real.error });
  if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
  const idsReal = filasReal.map((f) => Number(f.fila_id));
  const idsNuevo = nuevo.filas.map((f) => f.id);
  if (idsReal.join() !== idsNuevo.join())
    diferencias.push({ orden: { real: idsReal.slice(0, 8), nuevo: idsNuevo.slice(0, 8) } });
  const porId = new Map(nuevo.filas.map((f) => [f.id, f]));
  for (const fr of filasReal) {
    const fn = porId.get(Number(fr.fila_id));
    if (!fn) continue;
    if (String(fr.nombre_fila ?? '') !== String(fn.nombre ?? ''))
      diferencias.push({ id: fr.fila_id, nombre: [fr.nombre_fila, fn.nombre] });
    for (const a of nuevo.anios) {
      if (!igual(fr[`acum_year_${a}`], fn.anios[String(a)]))
        diferencias.push({
          id: fr.fila_id,
          anio: a,
          real: fr[`acum_year_${a}`],
          nuevo: fn.anios[String(a)],
        });
      for (const m of nuevo.meses) {
        if (!igual(fr[`acum_year_${a}_month_${m}`], fn.meses[`${a}-${m}`]))
          diferencias.push({
            id: fr.fila_id,
            mes: `${a}-${m}`,
            real: fr[`acum_year_${a}_month_${m}`],
          });
      }
    }
    if (
      'variacion_porcentual' in fr &&
      !igual(fr.variacion_porcentual, fn.variacionPorcentual, 0.051)
    )
      diferencias.push({
        id: fr.fila_id,
        variacion: [fr.variacion_porcentual, fn.variacionPorcentual],
      });
    if (diferencias.length > 5) break;
  }
  revisar(
    `Comparativo de compras: ${caso.nombre} (${nuevo.total} filas)`,
    diferencias.length === 0,
    diferencias.slice(0, 6),
  );
}

await pool.end();
console.log(
  `\n${casos - fallas}/${casos} casos iguales${fallas ? `, ${fallas} con diferencias` : ''}.`,
);
process.exit(fallas ? 1 : 0);
