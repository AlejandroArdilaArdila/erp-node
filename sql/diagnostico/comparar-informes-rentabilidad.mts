/**
 * Prueba de SOLO LECTURA de los informes de rentabilidad de la aplicación web (Utilidad real,
 * Margen por producto, Ingresos por cliente) contra el informe REAL de Dolibarr (custom/informes)
 * sobre la misma base: mismas filas, orden, conteo y totales.
 *  - erp-node: los repositorios reales con una conexión en `SET SESSION TRANSACTION READ ONLY`
 *    (cualquier escritura falla) y las constantes de configuración simuladas en memoria.
 *  - Dolibarr: php/informe-dolibarr.php (solo lectura, constantes solo en memoria). Utilidad real
 *    exige el permiso ver_informe_utilidad_factura en $user->rights (el administrador en memoria
 *    del script no lo tiene): se corre el mismo script con ese permiso añadido EN MEMORIA, sin
 *    tocar el archivo ni la base.
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-informes-rentabilidad.mts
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
const { UtilidadFacturaRepositorio } =
  await import('../../libs/domain/src/informes/rentabilidad/utilidad-factura.repositorio.js');
const { MargenProductoRepositorio } =
  await import('../../libs/domain/src/informes/rentabilidad/margen-producto.repositorio.js');
const { IngresosClienteRepositorio } =
  await import('../../libs/domain/src/informes/rentabilidad/ingresos-cliente.repositorio.js');
const { SelectoresRentabilidadRepositorio } =
  await import('../../libs/domain/src/informes/rentabilidad/selectores-rentabilidad.repositorio.js');
const { InformesRentabilidadService } =
  await import('../../libs/domain/src/informes/rentabilidad/informes-rentabilidad.service.js');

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
const config = new ConfigInformesService(new ConfigInformesRepositorio(db), {
  valores: async (nombres: string[]) =>
    new Map(nombres.filter((x) => constantes.has(x)).map((x) => [x, constantes.get(x)!])),
} as never);
const servicio = new InformesRentabilidadService(
  new UtilidadFacturaRepositorio(db),
  new MargenProductoRepositorio(db),
  new IngresosClienteRepositorio(db),
  new SelectoresRentabilidadRepositorio(db),
  config,
);

const PHP = new URL('./php/informe-dolibarr.php', import.meta.url).pathname;
/**
 * informe-dolibarr.php tal cual, con los permisos de los informes añadidos al usuario en memoria
 * (se evalúa el mismo código; el archivo no cambia).
 */
const PRELUDIO = `
$archivoPhp = $argv[1]; array_splice($argv, 1, 1);
$codigo = preg_replace('/^<\\?php/', '', file_get_contents($archivoPhp));
$marca = '$user->admin = 1;';
if (substr_count($codigo, $marca) !== 1) { fwrite(STDERR, "informe-dolibarr.php cambió\\n"); exit(1); }
$codigo = str_replace($marca, $marca . ' $user->rights = json_decode(json_encode(["informes" => ["informes" => ["ver_informe_utilidad_factura" => 1, "ver_informe_margen_producto" => 1, "ver_informe_ingresos_cliente" => 1]]]));', $codigo);
eval($codigo);`;
function dolibarr(clase: string, metodo: string, cuerpo: unknown, consts: Record<string, string>) {
  const salida = execFileSync(
    'php83',
    ['-r', PRELUDIO, PHP, clase, metodo, JSON.stringify(cuerpo), JSON.stringify(consts)],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, TEMPORALES: '0' },
    },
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
const igual = (a: unknown, b: unknown) =>
  a === null || a === undefined || a === ''
    ? b === null || b === undefined || b === ''
    : b !== null && b !== undefined && b !== '' && Math.abs(Number(a) - Number(b)) < 0.0051;
const igualTexto = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '');

// ── Datos para los casos ──────────────────────────────────────────────────────────────────
const [rango] = await filas(
  `SELECT DATE_FORMAT(MIN(datef), '%Y-%m-%d') AS desde, DATE_FORMAT(MAX(datef), '%Y-%m-%d') AS hasta
   FROM llx_facture WHERE fk_statut IN (1, 2)`,
);
const desde = String(rango?.desde ?? '2026-01-01');
const hasta = String(rango?.hasta ?? '2026-12-31');
const categorias = (
  await filas(
    `SELECT cp.fk_categorie AS id, COUNT(*) n FROM llx_categorie_product cp
     JOIN llx_facturedet fd ON fd.fk_product = cp.fk_product GROUP BY cp.fk_categorie ORDER BY n DESC LIMIT 2`,
  )
).map((f) => Number(f.id));
const [unTercero] = await filas(
  'SELECT fk_soc AS id FROM llx_facture WHERE fk_statut IN (1, 2) GROUP BY fk_soc ORDER BY COUNT(*) DESC LIMIT 1',
);
const [unProducto] = await filas(
  `SELECT fd.fk_product AS id FROM llx_facturedet fd JOIN llx_facture f ON f.rowid = fd.fk_facture
   WHERE f.fk_statut IN (1, 2) AND fd.fk_product > 0 GROUP BY fd.fk_product ORDER BY COUNT(*) DESC LIMIT 1`,
);
const [costos] = await filas('SELECT COUNT(*) AS n FROM llx_integros_factura_costo');
const [notasCredito] = await filas(
  'SELECT COUNT(*) AS n FROM llx_facture WHERE type = 2 AND fk_statut IN (1, 2)',
);
const [variosComerciales] = await filas(
  'SELECT COUNT(*) AS n FROM (SELECT fk_soc FROM llx_societe_commerciaux GROUP BY fk_soc HAVING COUNT(*) > 1) x',
);
const [dosCategorias] = await filas(
  `SELECT COUNT(*) AS n FROM (SELECT fk_product FROM llx_categorie_product
   WHERE fk_categorie IN (${categorias.join(',') || '0'}) GROUP BY fk_product HAVING COUNT(*) > 1) x`,
);
console.log(
  `Periodo ${desde} a ${hasta}; categorías ${categorias.join(',') || '—'}; tercero ${String(unTercero?.id ?? '—')}; producto ${String(unProducto?.id ?? '—')}`,
);
console.log(
  `Costos vinculados: ${String(costos?.n)}; notas crédito: ${String(notasCredito?.n)}; clientes con varios comerciales: ${String(variosComerciales?.n)}; productos en las 2 categorías: ${String(dosCategorias?.n)}\n`,
);

const FUENTES = ['pmp', 'ultima_factura', 'ultimo_proveedor', 'mejor_proveedor', 'costo', 'venta'];

// ── Utilidad real ─────────────────────────────────────────────────────────────────────────
interface Caso {
  nombre: string;
  consts: Record<string, string>;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
}
{
  const php = { startDate: desde, endDate: hasta, take: 500 };
  const base = { fechaDesde: desde, fechaHasta: hasta };
  const casosU: Caso[] = [];
  for (const fuente of FUENTES) {
    for (const tipo of ['pct', 'valor']) {
      for (const formula of ['utilidad', 'rentabilidad']) {
        if (tipo === 'valor' && formula === 'rentabilidad') continue; // la fórmula no aplica
        casosU.push({
          nombre: `costo ${fuente}, margen ${tipo}${tipo === 'pct' ? ` (${formula})` : ''}`,
          consts: {
            INFORMES_UTILIDAD_COSTO: fuente,
            INFORMES_UTILIDAD_TIPO: tipo,
            PRECIOS_TIPO_MARGEN: formula,
          },
          php,
          nuevo: { cantidad: 500, parametros: base },
        });
      }
    }
  }
  const pmp = { INFORMES_UTILIDAD_COSTO: 'pmp', PRECIOS_TIPO_MARGEN: 'rentabilidad' };
  for (const agrupacion of ['cliente', 'producto', 'categoria', 'mes']) {
    casosU.push({
      nombre: `agrupado por ${agrupacion}`,
      consts: pmp,
      php: { ...php, agrupacion },
      nuevo: { cantidad: 500, parametros: { ...base, agrupacion } },
    });
  }
  casosU.push(
    {
      nombre: 'por producto, orden por margen ascendente',
      consts: pmp,
      php: { ...php, agrupacion: 'producto', sorted: [{ name: 'margen', direction: 'ascending' }] },
      nuevo: {
        cantidad: 500,
        orden: { campo: 'margen', descendente: false },
        parametros: { ...base, agrupacion: 'producto' },
      },
    },
    {
      nombre: 'orden por fecha descendente, página 2 de 20',
      consts: pmp,
      php: { ...php, take: 20, skip: 20, sorted: [{ name: 'fecha', direction: 'descending' }] },
      nuevo: {
        desde: 20,
        cantidad: 20,
        orden: { campo: 'fecha', descendente: true },
        parametros: base,
      },
    },
    {
      nombre: 'filtro utilidad > 5000',
      consts: pmp,
      php: { ...php, where: [{ field: 'utilidad', operator: 'greaterthan', value: 5000 }] },
      nuevo: {
        cantidad: 500,
        filtros: [{ campo: 'utilidad', operador: 'mayor', valores: [5000] }],
        parametros: base,
      },
    },
    {
      nombre: 'por producto, filtro descripción contiene "a"',
      consts: pmp,
      php: {
        ...php,
        agrupacion: 'producto',
        where: [{ field: 'descripcion', operator: 'contains', value: 'a' }],
      },
      nuevo: {
        cantidad: 500,
        filtros: [{ campo: 'descripcion', operador: 'contiene', valores: ['a'] }],
        parametros: { ...base, agrupacion: 'producto' },
      },
    },
    {
      nombre: 'solo facturas con costos vinculados',
      consts: pmp,
      php: { ...php, soloConCostos: '1' },
      nuevo: { cantidad: 500, parametros: { ...base, soloConCostos: true } },
    },
    {
      nombre: 'página más allá del final (conteo y totales aparte)',
      consts: pmp,
      php: { ...php, take: 50, skip: 5000 },
      nuevo: { desde: 5000, cantidad: 50, parametros: base },
    },
    {
      nombre: 'un solo día (el último)',
      consts: pmp,
      php: { ...php, startDate: hasta },
      nuevo: { cantidad: 500, parametros: { ...base, fechaDesde: hasta } },
    },
  );
  if (unTercero) {
    casosU.push({
      nombre: `un cliente (${Number(unTercero.id)})`,
      consts: pmp,
      php: { ...php, terceroId: Number(unTercero.id) },
      nuevo: { cantidad: 500, parametros: { ...base, tercero: Number(unTercero.id) } },
    });
  }
  const PARES: Array<[string, string, boolean]> = [
    ['id', 'id', false],
    ['clave', 'clave', false],
    ['descripcion', 'descripcion', false],
    ['fecha', 'fecha', false],
    ['facturas', 'facturas', true],
    ['venta', 'venta', true],
    ['costo_productos', 'costoProductos', true],
    ['costos_vinculados', 'costosVinculados', true],
    ['utilidad', 'utilidad', true],
    ['margen', 'margen', true],
  ];
  for (const caso of casosU) {
    constantes = new Map(Object.entries(caso.consts));
    const real = dolibarr('utilidadfactura', 'listUtilidad', caso.php, caso.consts);
    const nuevo = await servicio.consultarUtilidad(1, caso.nuevo);
    const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
    const diferencias: unknown[] = [];
    if (Number(real.rowCount) !== nuevo.total)
      diferencias.push({ conteo: [real.rowCount, nuevo.total] });
    if (filasReal.length !== nuevo.filas.length)
      diferencias.push({ filas: [filasReal.length, nuevo.filas.length] });
    filasReal.forEach((fr, i) => {
      const fn = nuevo.filas[i] as unknown as Record<string, unknown> | undefined;
      if (!fn || diferencias.length > 5) return;
      for (const [a, b, num] of PARES) {
        const ok = num ? igual(fr[a], fn[b]) : igualTexto(fr[a], fn[b]);
        if (!ok) diferencias.push({ i, clave: fr.clave, campo: b, real: fr[a], nuevo: fn[b] });
      }
    });
    const tr = (real.totales ?? {}) as Record<string, unknown>;
    for (const [a, b] of [
      ['venta', 'venta'],
      ['costo_productos', 'costoProductos'],
      ['costos_vinculados', 'costosVinculados'],
      ['utilidad', 'utilidad'],
      ['margen', 'margen'],
    ] as const) {
      if (!igual(tr[a], nuevo.totales[b]))
        diferencias.push({ totales: b, real: tr[a], nuevo: nuevo.totales[b] });
    }
    if (real.tipoMargen !== nuevo.forma)
      diferencias.push({ forma: [real.tipoMargen, nuevo.forma] });
    revisar(
      `Utilidad real: ${caso.nombre} (${nuevo.total} filas)`,
      diferencias.length === 0,
      diferencias.slice(0, 6),
    );
  }
}

// ── Margen por producto ───────────────────────────────────────────────────────────────────
{
  const php = { startDate: desde, endDate: hasta, take: 500 };
  const base = { fechaDesde: desde, fechaHasta: hasta };
  const casosM: Array<Caso & { esperado?: string }> = [];
  for (const fuente of FUENTES) {
    for (const tipo of ['valor', 'pct']) {
      for (const formula of ['utilidad', 'rentabilidad']) {
        if (tipo === 'valor' && formula === 'rentabilidad') continue;
        casosM.push({
          nombre: `costo ${fuente}, margen ${tipo}${tipo === 'pct' ? ` (${formula})` : ''}`,
          consts: {
            INFORMES_MARGEN_COSTO: fuente,
            INFORMES_MARGEN_TIPO: tipo,
            PRECIOS_TIPO_MARGEN: formula,
          },
          php,
          nuevo: { cantidad: 500, parametros: base },
        });
      }
    }
  }
  const pmp = {
    INFORMES_MARGEN_COSTO: 'pmp',
    INFORMES_MARGEN_TIPO: 'pct',
    PRECIOS_TIPO_MARGEN: 'utilidad',
  };
  casosM.push(
    {
      nombre: 'orden por margen ascendente (camino con costo)',
      consts: pmp,
      php: { ...php, sorted: [{ name: 'margen', direction: 'ascending' }] },
      nuevo: { cantidad: 500, orden: { campo: 'margen', descendente: false }, parametros: base },
    },
    {
      nombre: 'filtro compra sin IVA > 1000 (camino con costo)',
      consts: { INFORMES_MARGEN_COSTO: 'ultima_factura', PRECIOS_TIPO_MARGEN: 'rentabilidad' },
      php: { ...php, where: [{ field: 'precio_compra', operator: 'greaterthan', value: 1000 }] },
      nuevo: {
        cantidad: 500,
        filtros: [{ campo: 'precioCompra', operador: 'mayor', valores: [1000] }],
        parametros: base,
      },
    },
    {
      nombre: 'orden por cliente, página 3 de 25',
      consts: pmp,
      php: { ...php, take: 25, skip: 50, sorted: [{ name: 'cliente', direction: 'ascending' }] },
      nuevo: {
        desde: 50,
        cantidad: 25,
        orden: { campo: 'cliente', descendente: false },
        parametros: base,
      },
    },
    {
      nombre: 'filtro producto contiene "a" y venta > 3000',
      consts: pmp,
      php: {
        ...php,
        where: [
          { field: 'label', operator: 'contains', value: 'a' },
          { field: 'precio_venta', operator: 'greaterthan', value: 3000 },
        ],
      },
      nuevo: {
        cantidad: 500,
        filtros: [
          { campo: 'producto', operador: 'contiene', valores: ['a'] },
          { campo: 'precioVenta', operador: 'mayor', valores: [3000] },
        ],
        parametros: base,
      },
    },
    {
      nombre: 'solo servicios',
      consts: pmp,
      php: { ...php, tipos: '1' },
      nuevo: { cantidad: 500, parametros: { ...base, tipos: [1] } },
    },
    {
      nombre: 'solo productos',
      consts: pmp,
      php: { ...php, tipos: '0' },
      nuevo: { cantidad: 500, parametros: { ...base, tipos: [0] } },
    },
    {
      nombre: 'página más allá del final',
      consts: pmp,
      php: { ...php, take: 50, skip: 90000 },
      nuevo: { desde: 90000, cantidad: 50, parametros: base },
    },
    {
      nombre: 'un solo día (el último)',
      consts: pmp,
      php: { ...php, startDate: hasta },
      nuevo: { cantidad: 500, parametros: { ...base, fechaDesde: hasta } },
    },
  );
  if (unTercero) {
    casosM.push({
      nombre: `un cliente (${Number(unTercero.id)})`,
      consts: pmp,
      php: { ...php, terceroId: String(unTercero.id) },
      nuevo: { cantidad: 500, parametros: { ...base, tercero: Number(unTercero.id) } },
    });
  }
  if (unProducto) {
    casosM.push({
      nombre: `un producto (${Number(unProducto.id)})`,
      consts: pmp,
      php: { ...php, productoId: String(unProducto.id) },
      nuevo: { cantidad: 500, parametros: { ...base, producto: Number(unProducto.id) } },
    });
  }
  if (categorias.length) {
    casosM.push({
      nombre: `categorías (${categorias.join(',')})`,
      consts: pmp,
      php: { ...php, categoriaId: categorias.join(',') },
      nuevo: { cantidad: 500, parametros: { ...base, categorias } },
      esperado:
        Number(dosCategorias?.n) > 0
          ? 'Dolibarr repite las líneas de productos que están en las dos categorías (INNER JOIN)'
          : undefined,
    });
  }
  const PARES: Array<[string, string, boolean]> = [
    ['ref', 'ref', false],
    ['label', 'producto', false],
    ['factura', 'factura', false],
    ['tipo', 'tipo', false],
    ['fecha', 'fecha', false],
    ['cliente', 'cliente', false],
    ['cantidad', 'cantidad', true],
    ['tasa_iva', 'tasaIva', true],
    ['precio_venta', 'precioVenta', true],
    ['valor_iva', 'valorIva', true],
    ['precio_venta_iva', 'precioVentaIva', true],
    ['precio_compra', 'precioCompra', true],
    ['precio_compra_iva', 'precioCompraIva', true],
    ['margen', 'margen', true],
  ];
  for (const caso of casosM) {
    constantes = new Map(Object.entries(caso.consts));
    const real = dolibarr('margenporproducto', 'listMargenPorProducto', caso.php, caso.consts);
    const nuevo = await servicio.consultarMargen(1, caso.nuevo);
    const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
    const diferencias: unknown[] = [];
    if (Number(real.rowCount) !== nuevo.total)
      diferencias.push({ conteo: [real.rowCount, nuevo.total] });
    if (filasReal.length !== nuevo.filas.length)
      diferencias.push({ filas: [filasReal.length, nuevo.filas.length] });
    filasReal.forEach((fr, i) => {
      const fn = nuevo.filas[i] as unknown as Record<string, unknown> | undefined;
      if (!fn || diferencias.length > 5) return;
      for (const [a, b, num] of PARES) {
        const ok = num ? igual(fr[a], fn[b]) : igualTexto(fr[a], fn[b]);
        if (!ok) diferencias.push({ i, factura: fr.factura, campo: b, real: fr[a], nuevo: fn[b] });
      }
    });
    const ok = diferencias.length === 0;
    if (!ok && caso.esperado) {
      console.log(
        `DIF. ESPERADA Margen por producto: ${caso.nombre} → ${caso.esperado}: ${JSON.stringify(diferencias.slice(0, 2))}`,
      );
      continue;
    }
    revisar(
      `Margen por producto: ${caso.nombre} (${nuevo.total} líneas)`,
      ok,
      diferencias.slice(0, 6),
    );
  }
}

// ── Ingresos por cliente ──────────────────────────────────────────────────────────────────
{
  const casosI: Array<Omit<Caso, 'consts'>> = [];
  for (const [agrupacion, groupBy] of [
    ['clienteComercial', ''],
    ['cliente', 'cliente'],
    ['comercial', 'comercial'],
  ] as const) {
    casosI.push(
      {
        nombre: `${agrupacion}, sin periodo (toda la historia)`,
        php: { take: 500, groupBy },
        nuevo: { cantidad: 500, parametros: { agrupacion } },
      },
      {
        nombre: `${agrupacion}, periodo`,
        php: { take: 500, groupBy, startDate: desde, endDate: hasta },
        nuevo: { cantidad: 500, parametros: { agrupacion, fechaDesde: desde, fechaHasta: hasta } },
      },
    );
  }
  casosI.push(
    {
      nombre: 'orden por ingreso descendente, página 2 de 10',
      php: { take: 10, skip: 10, sorted: [{ name: 'income', direction: 'descending' }] },
      nuevo: { desde: 10, cantidad: 10, orden: { campo: 'ingreso', descendente: true } },
    },
    {
      nombre: 'orden por # facturas ascendente',
      php: { take: 500, sorted: [{ name: 'cant_fact', direction: 'ascending' }] },
      nuevo: { cantidad: 500, orden: { campo: 'facturas', descendente: false } },
    },
    {
      nombre: 'filtro ingreso sin IVA > 50000',
      php: { take: 500, where: [{ field: 'income_ht', operator: 'greaterthan', value: 50000 }] },
      nuevo: {
        cantidad: 500,
        filtros: [{ campo: 'ingresoSinIva', operador: 'mayor', valores: [50000] }],
      },
    },
    {
      nombre: 'filtro cliente contiene "a"',
      php: { take: 500, where: [{ field: 'customer_name', operator: 'contains', value: 'a' }] },
      nuevo: {
        cantidad: 500,
        filtros: [{ campo: 'cliente', operador: 'contiene', valores: ['a'] }],
      },
    },
    {
      nombre: 'página más allá del final',
      php: { take: 50, skip: 90000 },
      nuevo: { desde: 90000, cantidad: 50 },
    },
  );
  const PARES: Array<[string, string, boolean]> = [
    ['customer_id', 'idCliente', false],
    ['customer_name', 'cliente', false],
    ['comercial_id', 'idComercial', false],
    ['comercial_name', 'comercial', false],
    ['cant_fact', 'facturas', true],
    ['income', 'ingreso', true],
    ['income_ht', 'ingresoSinIva', true],
  ];
  constantes = new Map();
  for (const caso of casosI) {
    const real = dolibarr('informes', 'ingresosPorCliente', caso.php, {});
    const nuevo = await servicio.consultarIngresos(1, caso.nuevo);
    const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
    const diferencias: unknown[] = [];
    if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
    if (filasReal.length !== nuevo.filas.length)
      diferencias.push({ filas: [filasReal.length, nuevo.filas.length] });
    filasReal.forEach((fr, i) => {
      const fn = nuevo.filas[i] as unknown as Record<string, unknown> | undefined;
      if (!fn || diferencias.length > 5) return;
      for (const [a, b, num] of PARES) {
        const ok = num ? igual(fr[a], fn[b]) : igualTexto(fr[a], fn[b]);
        if (!ok) diferencias.push({ i, campo: b, real: fr[a], nuevo: fn[b] });
      }
    });
    const g = (real.grandTotals ?? {}) as Record<string, unknown>;
    if (!igual(g.total_income ?? 0, nuevo.totales.ingreso))
      diferencias.push({ totalIngreso: [g.total_income, nuevo.totales.ingreso] });
    // Dolibarr nunca calcula total_income_ht (siempre 0): se compara con la suma de sus filas
    // cuando la página trae todo.
    if (filasReal.length === Number(real.count)) {
      const suma = filasReal.reduce((s, f) => s + Number(f.income_ht), 0);
      if (!igual(suma, nuevo.totales.ingresoSinIva))
        diferencias.push({ totalSinIva: [suma, nuevo.totales.ingresoSinIva] });
    }
    revisar(
      `Ingresos por cliente: ${caso.nombre} (${nuevo.total} filas)`,
      diferencias.length === 0,
      diferencias.slice(0, 6),
    );
  }
}

// ── Selectores ────────────────────────────────────────────────────────────────────────────
{
  const comparar = async (
    nombre: string,
    clase: string,
    metodo: string,
    q: string,
    nuevo: Array<{ id: number; texto: string }>,
  ) => {
    const salida = execFileSync('php83', ['-r', PRELUDIO, PHP, clase, metodo, '{}', '{}'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, ARGS: JSON.stringify([q]) },
    });
    const real = (
      JSON.parse(salida.trim().split('\n').pop() ?? '{}') as {
        results: Array<{ id: number; text: string }>;
      }
    ).results;
    const idsReal = real.map((r) => Number(r.id)).sort((a, b) => a - b);
    const idsNuevo = nuevo.map((r) => r.id).sort((a, b) => a - b);
    revisar(`Selector ${nombre} q="${q}" (${nuevo.length})`, idsReal.join() === idsNuevo.join(), {
      real: idsReal.slice(0, 10),
      nuevo: idsNuevo.slice(0, 10),
    });
  };
  for (const q of ['', 'a']) {
    await comparar(
      'terceros (utilidad)',
      'utilidadfactura',
      'getTerceros',
      q,
      await servicio.terceros(1, q),
    );
    await comparar(
      'productos',
      'margenporproducto',
      'getProductos',
      q,
      await servicio.productos(1, q),
    );
    await comparar(
      'categorías',
      'margenporproducto',
      'getCategorias',
      q,
      await servicio.categorias(1, q),
    );
  }
}

console.log(`\n${casos - fallas}/${casos} casos iguales`);
await pool.end();
process.exit(fallas ? 1 : 0);
