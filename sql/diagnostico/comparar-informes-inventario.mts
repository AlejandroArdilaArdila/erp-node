/**
 * Prueba de SOLO LECTURA de los informes de inventario de la aplicación web contra el informe REAL
 * de Dolibarr sobre la misma base (ver comparar-informes-ventas.mts y php/informe-dolibarr.php).
 * Inventario se compara con la versión INSTALADA del informe (no la copia de modbk).
 * Mercancía agotada falla en Dolibarr con ONLY_FULL_GROUP_BY: se compara con lo que calcula su SQL
 * sin esa regla (SIN_GROUP_BY=1, solo en la sesión del PHP).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-informes-inventario.mts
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
const { MercanciaAgotadaRepositorio } =
  await import('../../libs/domain/src/informes/inventario/mercancia-agotada.repositorio.js');
const { ReabastecimientoRepositorio } =
  await import('../../libs/domain/src/informes/inventario/reabastecimiento.repositorio.js');
const { AjustesSalidaRepositorio } =
  await import('../../libs/domain/src/informes/inventario/ajustes-salida.repositorio.js');
const { InventarioRepositorio } =
  await import('../../libs/domain/src/informes/inventario/inventario.repositorio.js');
const { InformesInventarioService } =
  await import('../../libs/domain/src/informes/inventario/informes-inventario.service.js');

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
pool.on('connection', (c) => {
  (c as unknown as { query: (s: string) => void }).query('SET SESSION TRANSACTION READ ONLY');
});
const db = drizzle({ client: pool, schema: esquema, mode: 'default' }) as never;
const filas = async (s: string) => (await pool.query(s))[0] as Array<Record<string, unknown>>;

let constantes = new Map<string, string>();
const config = new ConfigInformesService(new ConfigInformesRepositorio(db), {
  valores: async (nombres: string[]) =>
    new Map(nombres.filter((x) => constantes.has(x)).map((x) => [x, constantes.get(x)!])),
} as never);
const servicio = new InformesInventarioService(
  new MercanciaAgotadaRepositorio(db),
  new ReabastecimientoRepositorio(db),
  new AjustesSalidaRepositorio(db),
  new InventarioRepositorio(db),
  config,
);

const PHP = new URL('./php/informe-dolibarr.php', import.meta.url).pathname;
function dolibarr(
  clase: string,
  metodo: string,
  cuerpo: unknown,
  consts: Record<string, string>,
  sinGroupBy = false,
  argumentos: unknown[] = [],
): Record<string, unknown> {
  const salida = execFileSync(
    'php83',
    [PHP, clase, metodo, JSON.stringify(cuerpo), JSON.stringify(consts)],
    {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        ...process.env,
        SIN_GROUP_BY: sinGroupBy ? '1' : '0',
        ARGS: JSON.stringify(argumentos),
      },
    },
  );
  const r = JSON.parse(salida.trim().split('\n').pop() ?? '{}') as unknown;
  return (typeof r === 'string' ? JSON.parse(r) : r) as Record<string, unknown>;
}

let fallas = 0;
let casos = 0;
const revisar = (nombre: string, ok: boolean, detalle?: unknown) => {
  casos++;
  if (!ok) fallas++;
  console.log(`${ok ? 'OK   ' : 'FALLA'} ${nombre}${ok ? '' : ` → ${JSON.stringify(detalle)}`}`);
};
const igual = (a: unknown, b: unknown) =>
  a === null || a === undefined || a === ''
    ? b === null || b === undefined || b === '' || Number(b) === 0
    : b !== null && b !== undefined && Math.abs(Number(a) - Number(b)) <= 0.0051; // medio centavo de redondeo

type Par = [string, string, 'n' | 't'];
/** Compara filas por clave; `ordenado`: además el mismo orden. */
function comparar(
  nombre: string,
  real: Array<Record<string, unknown>>,
  conteoReal: unknown,
  nuevo: Array<Record<string, unknown>>,
  conteoNuevo: number,
  claveReal: (f: Record<string, unknown>) => string,
  claveNueva: (f: Record<string, unknown>) => string,
  pares: Par[],
  ordenado: boolean,
  extra: unknown[] = [],
) {
  const dif: unknown[] = [...extra];
  if (Number(conteoReal) !== conteoNuevo) dif.push({ conteo: [conteoReal, conteoNuevo] });
  const kr = real.map(claveReal);
  const kn = nuevo.map(claveNueva);
  if (ordenado ? kr.join() !== kn.join() : [...kr].sort().join() !== [...kn].sort().join()) {
    dif.push({ filas: { real: kr.slice(0, 5), nuevo: kn.slice(0, 5) } });
  }
  const porClave = new Map(nuevo.map((f) => [claveNueva(f), f]));
  for (const fr of real) {
    const fn = porClave.get(claveReal(fr));
    if (!fn) continue;
    for (const [a, b, tipo] of pares) {
      const ok = tipo === 'n' ? igual(fr[a], fn[b]) : String(fr[a] ?? '') === String(fn[b] ?? '');
      if (!ok) dif.push({ fila: claveReal(fr), campo: b, real: fr[a], nuevo: fn[b] });
    }
    if (dif.length > 5) break;
  }
  revisar(`${nombre} (${conteoNuevo})`, dif.length === 0, dif.slice(0, 6));
}

// ── Mercancía agotada ─────────────────────────────────────────────────────────────────────
const PARES_AGOTADA: Par[] = [
  ['ref', 'ref', 't'],
  ['label', 'nombre', 't'],
  ['stock_actual', 'stock', 'n'],
  ['almacen', 'almacen', 't'],
  ['proveedor', 'proveedor', 't'],
  ['ref_proveedor', 'refProveedor', 't'],
  ['ultima_factura', 'ultimaFactura', 't'],
  ['en_venta', 'enVenta', 't'],
  ['en_compra', 'enCompra', 't'],
];
const claveAgotada = (a: unknown, b: unknown) => `${String(a)}-${String(b ?? 0)}`;
const casosAgotada: Array<{
  nombre: string;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
  consts?: Record<string, string>;
}> = [
  { nombre: 'todo', php: { take: 100000 }, nuevo: { cantidad: 500 } },
  {
    nombre: 'filtro nombre contiene "leche"',
    php: { take: 100000, where: [{ field: 'label', operator: 'contains', value: 'leche' }] },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'nombre', operador: 'contiene', valores: ['leche'] }],
    },
  },
  {
    nombre: 'stock < 0 y en venta = Sí',
    php: {
      take: 100000,
      where: [
        { field: 'stock_actual', operator: 'lessthan', value: 0 },
        { field: 'en_venta', operator: 'equal', value: 'Sí' },
      ],
    },
    nuevo: {
      cantidad: 500,
      filtros: [
        { campo: 'stock', operador: 'menor', valores: [0] },
        { campo: 'enVenta', operador: 'igual', valores: ['Sí'] },
      ],
    },
  },
  {
    nombre: 'con INFORMES_OCULTAR_DESCODIFICADOS y STOCK_SUPPORTS_SERVICES',
    php: { take: 100000 },
    nuevo: { cantidad: 500 },
    consts: { INFORMES_OCULTAR_DESCODIFICADOS: '1', STOCK_SUPPORTS_SERVICES: '1' },
  },
];
for (const caso of casosAgotada) {
  constantes = new Map(Object.entries(caso.consts ?? {}));
  const real = dolibarr(
    'mercanciaagotada',
    'listMercanciaVenta',
    caso.php,
    caso.consts ?? {},
    true,
  );
  // Todas las páginas de erp-node (máximo 500 por página).
  const todas: Array<Record<string, unknown>> = [];
  let total = 0;
  for (let desde = 0; ; desde += 500) {
    const r = await servicio.mercanciaAgotada(1, { ...caso.nuevo, desde });
    total = r.total;
    todas.push(...(r.filas as unknown as Array<Record<string, unknown>>));
    if (todas.length >= total || r.filas.length === 0) break;
  }
  comparar(
    `Mercancía agotada: ${caso.nombre}`,
    (real.rowData as Array<Record<string, unknown>>) ?? [],
    real.rowCount,
    todas,
    total,
    (f) => claveAgotada(f.rowid, f.almacen_id),
    (f) => claveAgotada(f.idProducto, f.idAlmacen),
    PARES_AGOTADA,
    false,
  );
}
{
  // Orden y paginación (orden por nombre: Dolibarr no desempata, se compara la página como conjunto).
  const real = dolibarr(
    'mercanciaagotada',
    'listMercanciaVenta',
    { take: 30, skip: 60, sorted: [{ name: 'ref', direction: 'descending' }] },
    {},
    true,
  );
  const nuevo = await servicio.mercanciaAgotada(1, {
    desde: 60,
    cantidad: 30,
    orden: { campo: 'ref', descendente: true },
  });
  comparar(
    'Mercancía agotada: orden por ref descendente, página 3 de 30',
    (real.rowData as Array<Record<string, unknown>>) ?? [],
    real.rowCount,
    nuevo.filas as unknown as Array<Record<string, unknown>>,
    nuevo.total,
    (f) => claveAgotada(f.rowid, f.almacen_id),
    (f) => claveAgotada(f.idProducto, f.idAlmacen),
    PARES_AGOTADA,
    true,
  );
}
{
  const real = dolibarr('mercanciaagotada', 'listMercanciaVenta', { take: 5 }, {}, false);
  console.log(
    `      (Dolibarr sin cambiar sql_mode: ${String(real.error ?? 'sin error').slice(0, 90)}…)`,
  );
}

// ── Reabastecimiento ──────────────────────────────────────────────────────────────────────
const PARES_REAB: Par[] = [
  ['ref', 'ref', 't'],
  ['label', 'nombre', 't'],
  ['promedio_qty', 'promedioCantidad', 'n'],
  ['promedio_dias', 'promedioDias', 'n'],
  ['ultima_compra', 'ultimaCompra', 't'],
  ['stock', 'stock', 'n'],
  ['en_venta', 'enVenta', 't'],
  ['en_compra', 'enCompra', 't'],
];
for (const caso of [
  { nombre: 'orden por ref, página 1', php: { take: 500 }, nuevo: { cantidad: 500 } },
  {
    nombre: 'página 4 de 200',
    php: { take: 200, skip: 600 },
    nuevo: { desde: 600, cantidad: 200 },
  },
  {
    nombre: 'stock > 100, orden por stock descendente',
    php: {
      take: 500,
      where: [{ field: 'stock', operator: 'greaterthan', value: 100 }],
      sorted: [{ name: 'stock', direction: 'descending' }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'stock', operador: 'mayor', valores: [100] }],
      orden: { campo: 'stock', descendente: true },
    },
  },
  {
    nombre: 'nombre empieza con "A"',
    php: { take: 500, where: [{ field: 'label', operator: 'startswith', value: 'A' }] },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'nombre', operador: 'empiezaCon', valores: ['A'] }],
    },
  },
]) {
  constantes = new Map();
  const real = dolibarr('reabastecimiento', 'listReabastecimiento', caso.php, {});
  const nuevo = await servicio.reabastecimientoProductos(1, caso.nuevo);
  // Con orden por stock hay empates: el original no desempata; se compara como conjunto.
  const ordenado = !caso.nombre.includes('stock');
  comparar(
    `Reabastecimiento: ${caso.nombre}`,
    (real.rowData as Array<Record<string, unknown>>) ?? [],
    real.rowCount,
    nuevo.filas as unknown as Array<Record<string, unknown>>,
    nuevo.total,
    (f) => String(f.rowid),
    (f) => String(f.idProducto),
    PARES_REAB,
    ordenado,
  );
}

// ── Ajustes de salida ─────────────────────────────────────────────────────────────────────
const [rango] = await filas(
  `SELECT DATE_FORMAT(MIN(datem), '%Y-%m-%d') d, DATE_FORMAT(MAX(datem), '%Y-%m-%d') h FROM llx_stock_mouvement
   WHERE (origintype IS NULL OR origintype = '') AND (fk_origin IS NULL OR fk_origin = 0)`,
);
const [unUsuario] = await filas(
  `SELECT fk_user_author u FROM llx_stock_mouvement WHERE (origintype IS NULL OR origintype = '')
   GROUP BY fk_user_author ORDER BY COUNT(*) DESC LIMIT 1`,
);
const d = String(rango?.d),
  h = String(rango?.h);
const PARES_AJUSTES: Par[] = [
  ['product_ref', 'refProducto', 't'],
  ['produit', 'producto', 't'],
  ['qty_original', 'cantidadOriginal', 'n'],
  ['qty', 'cantidad', 'n'],
  ['tipo_es', 'tipo', 't'],
  ['costo_unitario', 'costoUnitario', 'n'],
  ['costo_total', 'costoTotal', 'n'],
  ['vlr_imp', 'valorConIva', 'n'],
  ['datem', 'fecha', 't'],
  ['label', 'etiqueta', 't'],
  ['inventorycode', 'codigoInventario', 't'],
  ['tva_tx', 'tasaIva', 'n'],
  ['cost_price', 'costoFicha', 'n'],
  ['unidad_medida', 'unidadMedida', 't'],
  ['unidad_embalaje', 'unidadEmbalaje', 't'],
];
for (const caso of [
  {
    nombre: `todo el periodo (${d} a ${h})`,
    php: { startDate: d, endDate: h, take: 500 },
    nuevo: { cantidad: 500, parametros: { fechaDesde: d, fechaHasta: h } },
  },
  {
    nombre: 'página 2 de 100',
    php: { startDate: d, endDate: h, take: 100, skip: 100 },
    nuevo: { desde: 100, cantidad: 100, parametros: { fechaDesde: d, fechaHasta: h } },
  },
  {
    nombre: 'orden por costo total ascendente',
    php: {
      startDate: d,
      endDate: h,
      take: 500,
      sorted: [{ name: 'costo_total', direction: 'ascending' }],
    },
    nuevo: {
      cantidad: 500,
      orden: { campo: 'costoTotal', descendente: false },
      parametros: { fechaDesde: d, fechaHasta: h },
    },
  },
  {
    nombre: 'filtro producto contiene "a" y cantidad < 0',
    php: {
      startDate: d,
      endDate: h,
      take: 500,
      where: [
        { field: 'produit', operator: 'contains', value: 'a' },
        { field: 'qty', operator: 'lessthan', value: 0 },
      ],
    },
    nuevo: {
      cantidad: 500,
      filtros: [
        { campo: 'producto', operador: 'contiene', valores: ['a'] },
        { campo: 'cantidad', operador: 'menor', valores: [0] },
      ],
      parametros: { fechaDesde: d, fechaHasta: h },
    },
  },
  {
    nombre: `usuario ${String(unUsuario?.u)}, un solo día (${h})`,
    php: { startDate: h, endDate: h, take: 500, idsUsers: JSON.stringify([Number(unUsuario?.u)]) },
    nuevo: {
      cantidad: 500,
      parametros: { fechaDesde: h, fechaHasta: h, usuarios: [Number(unUsuario?.u)] },
    },
  },
]) {
  const real = dolibarr('ajustessalida', 'listAjusteSalida', caso.php, {});
  const nuevo = await servicio.ajustesSalida(caso.nuevo);
  const s = (real.summary ?? {}) as Record<string, unknown>;
  const extra: unknown[] = [];
  for (const [a, b] of [
    ['qty', 'cantidad'],
    ['costo', 'costo'],
    ['vlr_imp', 'valorConIva'],
  ] as const) {
    if (!igual(s[a] ?? 0, nuevo.totales[b]))
      extra.push({ totales: b, real: s[a], nuevo: nuevo.totales[b] });
  }
  comparar(
    `Ajustes de salida: ${caso.nombre}`,
    (real.rowData as Array<Record<string, unknown>>) ?? [],
    real.count,
    nuevo.filas as unknown as Array<Record<string, unknown>>,
    nuevo.total,
    (f) => String(f.mid),
    (f) => String(f.idMovimiento),
    PARES_AJUSTES,
    true,
    extra,
  );
}

// ── Inventario ────────────────────────────────────────────────────────────────────────────
const PARES_INVENTARIO: Par[] = [
  ['ref', 'ref', 't'],
  ['label', 'nombre', 't'],
  ['ean13', 'ean13', 't'],
  ['categoria_proveedor', 'categoriaProveedor', 't'],
  ['almacen', 'almacen', 't'],
  ['lote', 'lote', 't'],
  ['total_entradas', 'entradas', 'n'],
  ['total_salidas', 'salidas', 'n'],
  ['stock', 'stock', 'n'],
  ['unit_cost', 'costoUnitario', 'n'],
  ['total_cost', 'costoTotal', 'n'],
  ['sale_price_ttc', 'precioVentaIva', 'n'],
  ['margen', 'margen', 'n'],
  ['en_venta', 'enVenta', 't'],
  ['en_compra', 'enCompra', 't'],
];
const claveInv = (p: unknown, e: unknown, l: unknown) =>
  `${String(p)}-${String(e)}-${String(l ?? '')}`;
const [unaCategoria] = await filas(
  `SELECT cp.fk_categorie c FROM llx_categorie_product cp INNER JOIN llx_product p ON p.rowid = cp.fk_product
   WHERE p.fk_product_type = 0 GROUP BY cp.fk_categorie ORDER BY COUNT(*) DESC LIMIT 1`,
);
const tresProductos = (
  await filas(
    `SELECT p.rowid id FROM llx_product p INNER JOIN llx_product_stock ps ON ps.fk_product = p.rowid
     WHERE p.fk_product_type = 0 AND ps.reel <> 0 ORDER BY p.rowid LIMIT 3`,
  )
).map((f) => Number(f.id));
type CasoInv = {
  nombre: string;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
  consts?: Record<string, string>;
  /** Todas las páginas (PHP de a 1.000, erp-node de a 500). */
  todo?: boolean;
};
const casosInventario: CasoInv[] = [
  { nombre: 'todo (costo de la ficha)', php: {}, nuevo: {}, todo: true },
  {
    nombre: 'PMP, costo con IVA, margen rentabilidad',
    php: {},
    nuevo: {},
    todo: true,
    consts: {
      INFORMES_INVENTARIO_COSTO: 'pmp',
      INFORMES_INVENTARIO_COSTO_IVA: 'con',
      PRECIOS_TIPO_MARGEN: 'rentabilidad',
    },
  },
  {
    nombre: 'última factura de compra (respaldo)',
    php: {},
    nuevo: {},
    todo: true,
    consts: { INFORMES_INVENTARIO_COSTO: 'ultima_factura' },
  },
  {
    nombre: 'mejor proveedor',
    php: { take: 500 },
    nuevo: { cantidad: 500 },
    consts: { INFORMES_INVENTARIO_COSTO: 'mejor_proveedor' },
  },
  {
    nombre: 'solo sus almacenes',
    php: {},
    nuevo: {},
    todo: true,
    consts: { INFORMES_INVENTARIO_ALMACENES: 'suyos' },
  },
  {
    nombre: 'con servicios y sin descodificados',
    php: {},
    nuevo: {},
    todo: true,
    consts: { STOCK_SUPPORTS_SERVICES: '1', INFORMES_OCULTAR_DESCODIFICADOS: '1' },
  },
  {
    nombre: 'nombre contiene "leche" y stock > 0',
    php: {
      take: 500,
      where: [
        { field: 'label', operator: 'contains', value: 'leche' },
        { field: 'stock', operator: 'greaterthan', value: 0 },
      ],
    },
    nuevo: {
      cantidad: 500,
      filtros: [
        { campo: 'nombre', operador: 'contiene', valores: ['leche'] },
        { campo: 'stock', operador: 'mayor', valores: [0] },
      ],
    },
  },
  {
    nombre: 'margen < 10, en venta = Sí',
    php: {
      take: 500,
      where: [
        { field: 'margen', operator: 'lessthan', value: 10 },
        { field: 'en_venta', operator: 'equal', value: 'Sí' },
      ],
    },
    nuevo: {
      cantidad: 500,
      filtros: [
        { campo: 'margen', operador: 'menor', valores: [10] },
        { campo: 'enVenta', operador: 'igual', valores: ['Sí'] },
      ],
    },
  },
  {
    nombre: 'código de barras empieza con "77"',
    php: { take: 500, where: [{ field: 'ean13', operator: 'startswith', value: '77' }] },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'codigosBarras', operador: 'empiezaCon', valores: ['77'] }],
    },
  },
  {
    nombre: 'orden por costo total descendente, página 2 de 100',
    php: { take: 100, skip: 100, sorted: [{ name: 'total_cost', direction: 'descending' }] },
    nuevo: { desde: 100, cantidad: 100, orden: { campo: 'costoTotal', descendente: true } },
  },
  {
    nombre: 'orden por stock ascendente (primera página)',
    php: { take: 200, sorted: [{ name: 'stock', direction: 'ascending' }] },
    nuevo: { cantidad: 200, orden: { campo: 'stock', descendente: false } },
  },
  {
    nombre: `categoría ${String(unaCategoria?.c)}`,
    php: { take: 500, categoria_id: String(unaCategoria?.c) },
    nuevo: { cantidad: 500, parametros: { categorias: [Number(unaCategoria?.c)] } },
  },
  {
    nombre: `productos ${tresProductos.join(', ')}`,
    php: { take: 500, producto_ids: tresProductos.join(',') },
    nuevo: { cantidad: 500, parametros: { productos: tresProductos } },
  },
];
for (const caso of casosInventario) {
  constantes = new Map(Object.entries(caso.consts ?? {}));
  // Dolibarr completo, con los mismos filtros y orden (páginas de 1.000 hasta que no haya más). Sus
  // filas repetidas (movimientos con lote '' y NULL, ver el repositorio) se juntan sumando entradas
  // y salidas: así queda lo que erp-node debe devolver.
  const crudas: Array<Record<string, unknown>> = [];
  let realConteo: unknown = 0;
  let realTotales: Record<string, unknown> | undefined;
  for (let skip = 0; ; skip += 1000) {
    const r = dolibarr(
      'inventario',
      'getListInventario',
      { ...caso.php, take: 1000, skip },
      caso.consts ?? {},
    );
    if (skip === 0) {
      realConteo = r.rowCount;
      realTotales = r.totals as Record<string, unknown> | undefined;
    }
    const d = (r.rowData as Array<Record<string, unknown>>) ?? [];
    crudas.push(...d);
    if (d.length < 1000) break;
  }
  const porClave = new Map<string, Record<string, unknown>>();
  const unicas: Array<Record<string, unknown>> = [];
  for (const f of crudas) {
    const k = claveInv(f.prodid, f.entid, f.lote);
    const previa = porClave.get(k);
    if (previa) {
      previa.total_entradas = Number(previa.total_entradas) + Number(f.total_entradas);
      previa.total_salidas = Number(previa.total_salidas) + Number(f.total_salidas);
    } else {
      const copia = { ...f };
      porClave.set(k, copia);
      unicas.push(copia);
    }
  }
  const desdeCaso = Number(caso.nuevo.desde ?? 0);
  const cantidadCaso = Number(caso.nuevo.cantidad ?? 50);
  const esperadas = caso.todo ? unicas : unicas.slice(desdeCaso, desdeCaso + cantidadCaso);

  const nuevas: Array<Record<string, unknown>> = [];
  let total = 0;
  let totales: Record<string, unknown> = {};
  for (let desde = desdeCaso; ; desde += 500) {
    const r = await servicio.consultarInventario(1, {
      ...caso.nuevo,
      ...(caso.todo ? { cantidad: 500 } : {}),
      desde,
    });
    total = r.total;
    if (desde === desdeCaso) totales = { ...r.totales };
    nuevas.push(...r.filas.map((f) => ({ ...f, ean13: f.codigosBarras.join('|') || null })));
    if (!caso.todo || nuevas.length >= total || r.filas.length === 0) break;
  }

  const extra: unknown[] = [];
  // El conteo de Dolibarr ya agrupaba bien: debe ser el número de filas sin repetir.
  if (Number(realConteo) !== unicas.length)
    extra.push({ conteoDolibarr: realConteo, filasSinRepetir: unicas.length });
  const suma = (campo: string) => unicas.reduce((s, f) => s + Number(f[campo] ?? 0), 0);
  const inflados: string[] = [];
  for (const [a, b] of [
    ['sale_price_ttc', 'precioVentaIva'],
    ['unit_cost', 'costoUnitario'],
    ['total_cost', 'costoTotal'],
  ] as const) {
    // Totales de miles de filas redondeados a 2 decimales: tolerancia de 1 peso.
    if (Math.abs(suma(a) - Number(totales[b])) > 1)
      extra.push({ totales: b, esperado: suma(a), nuevo: totales[b] });
    if (realTotales && Math.abs(Number(realTotales[a] ?? 0) - suma(a)) > 1)
      inflados.push(`${b} ${Math.round(Number(realTotales[a]))} vs ${Math.round(suma(a))}`);
  }
  comparar(
    `Inventario: ${caso.nombre}`,
    esperadas,
    unicas.length,
    nuevas,
    total,
    (f) => claveInv(f.prodid, f.entid, f.lote),
    (f) => claveInv(f.idProducto, f.idAlmacen, f.lote),
    PARES_INVENTARIO,
    true,
    extra,
  );
  if (crudas.length > unicas.length)
    console.log(
      `      (Dolibarr: ${crudas.length - unicas.length} filas repetidas; su grilla dice ${String(realConteo)} y no muestra las últimas${inflados.length ? `; totales inflados: ${inflados.join(', ')}` : ''})`,
    );
}
{
  // Configuración del costo: misma fuente, IVA y almacenes que lee Dolibarr.
  const consts = { INFORMES_INVENTARIO_COSTO: 'venta', INFORMES_INVENTARIO_COSTO_IVA: 'con' };
  constantes = new Map(Object.entries(consts));
  const real = dolibarr('inventario', 'getCostoConfig', {}, consts);
  const nuevo = await servicio.configCostoInventario();
  const claves = (real.opciones as Array<{ clave: string }>).map((o) => o.clave).join();
  revisar(
    'Inventario: configuración del costo (fuente "venta" → costo)',
    real.fuente === nuevo.fuente &&
      real.iva === nuevo.iva &&
      real.almacenes === nuevo.almacenes &&
      claves === nuevo.opciones.map((o) => o.clave).join(),
    { real: [real.fuente, real.iva, real.almacenes, claves], nuevo },
  );
}
for (const q of ['arroz', 'arroz/500', 'leche ; arroz', '77', '']) {
  constantes = new Map();
  const real = dolibarr('inventario', 'productosInventario', {}, {}, false, [
    q,
  ]) as unknown as Array<{
    id: number;
    text: string;
  }>;
  const nuevo = await servicio.productosInventario(1, q);
  // Orden por nombre (Dolibarr no desempata): mismos productos y mismos textos.
  const a = real.map((f) => `${f.id}:${f.text}`).sort();
  const b = nuevo.map((f) => `${f.id}:${f.texto ?? ''}`).sort();
  revisar(`Inventario: selector de productos "${q}" (${b.length})`, a.join() === b.join(), {
    real: a.slice(0, 4),
    nuevo: b.slice(0, 4),
  });
}

await pool.end();
console.log(
  `\n${casos - fallas}/${casos} casos iguales${fallas ? `, ${fallas} con diferencias` : ''}.`,
);
process.exit(fallas ? 1 : 0);
