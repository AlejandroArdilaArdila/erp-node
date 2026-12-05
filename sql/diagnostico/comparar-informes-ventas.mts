/**
 * Prueba de SOLO LECTURA de los informes de ventas de la aplicación web contra el informe REAL de
 * Dolibarr (custom/informes) sobre la misma base: misma respuesta fila por fila, totales y orden.
 *  - erp-node: los repositorios reales con una conexión en `SET SESSION TRANSACTION READ ONLY`
 *    (cualquier escritura falla) y las constantes de configuración simuladas en memoria.
 *  - Dolibarr: php/informe-dolibarr.php (también en solo lectura, constantes solo en memoria).
 *
 *   npx tsx --tsconfig tsconfig.json sql/diagnostico/comparar-informes-ventas.mts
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
const { VentasProductosRepositorio } =
  await import('../../libs/domain/src/informes/ventas/ventas-productos.repositorio.js');
const { VentasProductosService } =
  await import('../../libs/domain/src/informes/ventas/ventas-productos.service.js');
const { VentasClienteRepositorio } =
  await import('../../libs/domain/src/informes/ventas/ventas-cliente.repositorio.js');
const { VentasClienteService } =
  await import('../../libs/domain/src/informes/ventas/ventas-cliente.service.js');
const { VentasProductosMesRepositorio } =
  await import('../../libs/domain/src/informes/ventas/ventas-productos-mes.repositorio.js');
const { VentasProductosMesService } =
  await import('../../libs/domain/src/informes/ventas/ventas-productos-mes.service.js');
const { ResumenVentasRepositorio } =
  await import('../../libs/domain/src/informes/ventas/resumen-ventas.repositorio.js');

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
const productos = new VentasProductosService(new VentasProductosRepositorio(db), config);
const clientes = new VentasClienteService(new VentasClienteRepositorio(db), config);
const porMes = new VentasProductosMesService(new VentasProductosMesRepositorio(db), config);

const PHP = new URL('./php/informe-dolibarr.php', import.meta.url).pathname;
function dolibarr(clase: string, metodo: string, cuerpo: unknown, consts: Record<string, string>) {
  const salida = execFileSync(
    'php83',
    [PHP, clase, metodo, JSON.stringify(cuerpo), JSON.stringify(consts)],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
      // Ventas por cliente arma su agregado en una tabla TEMPORARY (ver informe-dolibarr.php).
      env: { ...process.env, TEMPORALES: clase === 'ventascliente' ? '1' : '0' },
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
    : b !== null && b !== undefined && Math.abs(Number(a) - Number(b)) < 0.005;

// ── Datos para los casos ──────────────────────────────────────────────────────────────────
const [rango] = await filas(
  `SELECT DATE_FORMAT(MIN(datef), '%Y-%m-%d') AS desde, DATE_FORMAT(MAX(datef), '%Y-%m-%d') AS hasta
   FROM llx_facture WHERE fk_statut IN (1, 2)`,
);
const desde = String(rango?.desde ?? '2026-01-01');
const hasta = String(rango?.hasta ?? '2026-12-31');
const usuarios = (
  await filas(
    'SELECT DISTINCT fk_user_valid AS id FROM llx_facture WHERE fk_statut IN (1, 2) AND fk_user_valid > 0 LIMIT 2',
  )
).map((f) => Number(f.id));
const categorias = (
  await filas(
    `SELECT cp.fk_categorie AS id, COUNT(*) n FROM llx_categorie_product cp
     JOIN llx_facturedet fd ON fd.fk_product = cp.fk_product GROUP BY cp.fk_categorie ORDER BY n DESC LIMIT 2`,
  )
).map((f) => Number(f.id));
const centros = (
  await filas(
    `SELECT DISTINCT cc.rowid AS id FROM llx_integros_centros_costos cc
     JOIN llx_entrepot_extrafields ee ON ee.fk_centro_costos = cc.rowid LIMIT 2`,
  ).catch(() => [])
).map((f) => Number(f.id));
console.log(
  `Periodo ${desde} a ${hasta}; usuarios ${usuarios.join(',') || '—'}; categorías ${categorias.join(',') || '—'}; centros ${centros.join(',') || '—'}\n`,
);

// ── Resumen de ventas ─────────────────────────────────────────────────────────────────────
{
  const nuevo = await new ResumenVentasRepositorio(db).consultar(
    { desde: 0, cantidad: 500, orden: null, filtros: [] },
    1,
  );
  const real = dolibarr('resumenventas', 'listResumenVentas', { take: 500 }, {});
  const sqlDirecto = await filas(
    `SELECT COUNT(*) n, CAST(SUM(total_ttc) AS DECIMAL(24,2)) t FROM llx_facture f WHERE f.entity = 1
     AND f.datef IS NOT NULL AND f.fk_statut IN (1, 2)
     AND NOT (f.type = 2 AND COALESCE(f.fk_facture_source, 0) IN (SELECT r.rowid FROM llx_facture r WHERE r.fk_statut = 3))`,
  );
  const sumaNuevo = nuevo.filas.reduce((s, f) => s + Number(f.totalFacturado), 0);
  revisar(
    'Resumen de ventas: totales = SQL directo sobre llx_facture',
    igual(sumaNuevo, sqlDirecto[0]?.t) &&
      nuevo.filas.reduce((s, f) => s + f.cantidadFacturas, 0) === Number(sqlDirecto[0]?.n),
    { nuevo: sumaNuevo, sql: sqlDirecto[0] },
  );
  console.log(
    `      (Dolibarr devuelve ${(real.rowData as unknown[]).length} filas: su SQL falla con ONLY_FULL_GROUP_BY)`,
  );
}

// ── Ventas de productos ───────────────────────────────────────────────────────────────────
interface Caso {
  nombre: string;
  consts: Record<string, string>;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
}
const casosProductos: Caso[] = [];
const fuentes = [
  'periodo',
  'pmp',
  'ultima_factura',
  'ultimo_proveedor',
  'mejor_proveedor',
  'costo',
  'venta',
];
for (const fuente of fuentes) {
  for (const iva of ['sin', 'con']) {
    for (const margen of ['utilidad', 'rentabilidad']) {
      casosProductos.push({
        nombre: `costo ${fuente}, IVA ${iva}, margen ${margen}`,
        consts: {
          INFORMES_VENTAS_PRODUCTOS_COSTO: fuente,
          INFORMES_VENTAS_PRODUCTOS_COSTO_IVA: iva,
          PRECIOS_TIPO_MARGEN: margen,
        },
        php: { startDate: desde, endDate: hasta, take: 500, skip: 0 },
        nuevo: { cantidad: 500, parametros: { fechaDesde: desde, fechaHasta: hasta } },
      });
    }
  }
}
const pmp = { INFORMES_VENTAS_PRODUCTOS_COSTO: 'pmp' };
casosProductos.push(
  {
    nombre: 'orden por total descendente, página 2 de 20',
    consts: pmp,
    php: {
      startDate: desde,
      endDate: hasta,
      take: 20,
      skip: 20,
      sorted: [{ name: 'total', direction: 'descending' }],
    },
    nuevo: {
      desde: 20,
      cantidad: 20,
      orden: { campo: 'total', descendente: true },
      parametros: { fechaDesde: desde, fechaHasta: hasta },
    },
  },
  {
    nombre: 'orden por margen % ascendente',
    consts: pmp,
    php: {
      startDate: desde,
      endDate: hasta,
      take: 500,
      sorted: [{ name: 'margen_porcentaje', direction: 'ascending' }],
    },
    nuevo: {
      cantidad: 500,
      orden: { campo: 'margenPorcentaje', descendente: false },
      parametros: { fechaDesde: desde, fechaHasta: hasta },
    },
  },
  {
    nombre: 'filtro de total (> 20000): totales con valores redondeados',
    consts: pmp,
    php: {
      startDate: desde,
      endDate: hasta,
      take: 500,
      where: [{ field: 'total', operator: 'greaterthan', value: 20000 }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'total', operador: 'mayor', valores: [20000] }],
      parametros: { fechaDesde: desde, fechaHasta: hasta },
    },
  },
  {
    nombre: 'página más allá del final (conteo y totales aparte)',
    consts: pmp,
    php: { startDate: desde, endDate: hasta, take: 50, skip: 5000 },
    nuevo: { desde: 5000, cantidad: 50, parametros: { fechaDesde: desde, fechaHasta: hasta } },
  },
  {
    nombre: 'un solo día (el primero)',
    consts: pmp,
    php: { startDate: desde, endDate: desde, take: 500 },
    nuevo: { cantidad: 500, parametros: { fechaDesde: desde, fechaHasta: desde } },
  },
);
if (usuarios.length) {
  casosProductos.push({
    nombre: `usuarios que validaron (${usuarios[0]})`,
    consts: pmp,
    php: { startDate: desde, endDate: hasta, take: 500, idsUsers: JSON.stringify([usuarios[0]]) },
    nuevo: {
      cantidad: 500,
      parametros: { fechaDesde: desde, fechaHasta: hasta, usuarios: [usuarios[0]] },
    },
  });
}
if (categorias.length) {
  casosProductos.push({
    nombre: `categorías de producto (${categorias.join(',')})`,
    consts: pmp,
    php: { startDate: desde, endDate: hasta, take: 500, categoriasProducto: categorias.join(',') },
    nuevo: { cantidad: 500, parametros: { fechaDesde: desde, fechaHasta: hasta, categorias } },
  });
}
if (centros.length) {
  casosProductos.push({
    nombre: `centro de costo (${centros.join(',')}) con MAIN_INFO_COSTCENTER=1`,
    consts: { ...pmp, MAIN_INFO_COSTCENTER: '1' },
    php: { startDate: desde, endDate: hasta, take: 500, idsCentrosCostos: centros },
    nuevo: {
      cantidad: 500,
      parametros: { fechaDesde: desde, fechaHasta: hasta, centrosCosto: centros },
    },
  });
}

const PARES: Array<[string, string]> = [
  ['qty', 'cantidad'],
  ['valor', 'precioPromedio'],
  ['total', 'total'],
  ['total_sin_iva', 'totalSinIva'],
  ['costo_promedio', 'costoPromedio'],
  ['cmv_estimado', 'cmv'],
  ['cmv_sin_iva', 'cmvSinIva'],
  ['margen_valor', 'margenValor'],
  ['margen_porcentaje', 'margenPorcentaje'],
  ['con_descuento', 'descuentoMaximo'],
];
for (const caso of casosProductos) {
  constantes = new Map(Object.entries(caso.consts));
  const real = dolibarr('ventasproductos', 'listVentasProductos', caso.php, caso.consts);
  const nuevo = await productos.consultar(1, caso.nuevo);
  const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
  const diferencias: unknown[] = [];
  if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
  const idsReal = filasReal.map((f) => Number(f.rowid));
  const idsNuevo = nuevo.filas.map((f) => f.id);
  if (idsReal.join() !== idsNuevo.join()) {
    diferencias.push({ orden: { real: idsReal.slice(0, 8), nuevo: idsNuevo.slice(0, 8) } });
  }
  const porId = new Map(nuevo.filas.map((f) => [f.id, f as unknown as Record<string, unknown>]));
  for (const fr of filasReal) {
    const fn = porId.get(Number(fr.rowid));
    if (!fn) continue;
    for (const [a, b] of PARES) {
      if (!igual(fr[a], fn[b]))
        diferencias.push({ id: fr.rowid, campo: b, real: fr[a], nuevo: fn[b] });
    }
    if (diferencias.length > 5) break;
  }
  const s = real.summary as Record<string, unknown>;
  for (const [a, b] of [
    ['total', 'total'],
    ['total_sin_iva', 'totalSinIva'],
    ['cmv', 'cmv'],
    ['margen', 'margen'],
  ] as const) {
    if (!igual(s[a], nuevo.totales[b]))
      diferencias.push({ totales: b, real: s[a], nuevo: nuevo.totales[b] });
  }
  revisar(
    `Ventas de productos: ${caso.nombre} (${nuevo.total} productos)`,
    diferencias.length === 0,
    diferencias.slice(0, 6),
  );
}

// ── Ventas por cliente ────────────────────────────────────────────────────────────────────
const [conApertura] = await filas(
  `SELECT ita.fk_user AS usuario, DATE_FORMAT(MIN(ita.fecha_apertura), '%Y-%m-%d') AS d,
          DATE_FORMAT(MAX(ita.fecha_apertura), '%Y-%m-%d') AS h
   FROM llx_facture f JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid
   JOIN llx_integrospos_terminal_aperturacierre ita ON ita.rowid = fe.fk_apertura
   WHERE f.fk_statut IN (1, 2) GROUP BY ita.fk_user ORDER BY COUNT(*) DESC LIMIT 1`,
).catch(() => []);
const [unaFactura] = await filas(
  'SELECT ref FROM llx_facture WHERE fk_statut IN (1, 2) ORDER BY rowid DESC LIMIT 1',
);
const [unTercero] = await filas(
  'SELECT fk_soc AS id FROM llx_facture WHERE fk_statut IN (1, 2) GROUP BY fk_soc ORDER BY COUNT(*) DESC LIMIT 1',
);
const base = { fechaDesde: desde, fechaHasta: hasta };
const casosCliente: Array<{
  nombre: string;
  php: Record<string, unknown>;
  nuevo: Record<string, unknown>;
}> = [
  {
    nombre: 'orden por defecto (última venta), todo el periodo',
    php: { startDate: desde, endDate: hasta, take: 1000 },
    nuevo: { cantidad: 500, parametros: base },
  },
  {
    nombre: 'orden por total descendente, página 3 de 25',
    php: {
      startDate: desde,
      endDate: hasta,
      take: 25,
      skip: 50,
      sorted: [{ name: 'total', direction: 'descending' }],
    },
    nuevo: {
      desde: 50,
      cantidad: 25,
      orden: { campo: 'total', descendente: true },
      parametros: base,
    },
  },
  {
    nombre: 'orden por producto ascendente',
    php: {
      startDate: desde,
      endDate: hasta,
      take: 500,
      sorted: [{ name: 'producto', direction: 'ascending' }],
    },
    nuevo: { cantidad: 500, orden: { campo: 'producto', descendente: false }, parametros: base },
  },
  {
    nombre: 'filtro de fila: producto contiene "a"',
    php: {
      startDate: desde,
      endDate: hasta,
      take: 500,
      where: [{ field: 'producto', operator: 'contains', value: 'a' }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'producto', operador: 'contiene', valores: ['a'] }],
      parametros: base,
    },
  },
  {
    nombre: 'filtro de totales: total > 30000',
    php: {
      startDate: desde,
      endDate: hasta,
      take: 500,
      where: [{ field: 'total', operator: 'greaterthan', value: 30000 }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'total', operador: 'mayor', valores: [30000] }],
      parametros: base,
    },
  },
  {
    nombre: 'página más allá del final',
    php: { startDate: desde, endDate: hasta, take: 50, skip: 9000 },
    nuevo: { desde: 9000, cantidad: 50, parametros: base },
  },
];
if (unaFactura) {
  casosCliente.push({
    nombre: `filtro de fila: ref. factura = ${String(unaFactura.ref)} (cambia las sumas)`,
    php: {
      startDate: desde,
      endDate: hasta,
      take: 500,
      where: [{ field: 'refFactura', operator: 'equal', value: unaFactura.ref }],
    },
    nuevo: {
      cantidad: 500,
      filtros: [{ campo: 'refFactura', operador: 'igual', valores: [String(unaFactura.ref)] }],
      parametros: base,
    },
  });
}
if (unTercero) {
  casosCliente.push({
    nombre: `un cliente (${Number(unTercero.id)})`,
    php: { startDate: desde, endDate: hasta, take: 500, tercero_id: Number(unTercero.id) },
    nuevo: { cantidad: 500, parametros: { ...base, tercero: Number(unTercero.id) } },
  });
}
if (categorias.length) {
  casosCliente.push({
    nombre: `categorías (${categorias.join(',')})`,
    php: { startDate: desde, endDate: hasta, take: 500, categoria_id: categorias.join(',') },
    nuevo: { cantidad: 500, parametros: { ...base, categorias } },
  });
}
if (conApertura) {
  const caja = {
    usuario: Number(conApertura.usuario),
    fechaDesde: String(conApertura.d),
    fechaHasta: String(conApertura.h),
  };
  casosCliente.push({
    nombre: `caja del usuario ${caja.usuario} (${caja.fechaDesde} a ${caja.fechaHasta})`,
    php: {
      startDate: desde,
      endDate: hasta,
      take: 500,
      caja_usuario_id: caja.usuario,
      caja_fecha_desde: caja.fechaDesde,
      caja_fecha_hasta: caja.fechaHasta,
    },
    nuevo: { cantidad: 500, parametros: { ...base, caja } },
  });
}
const PARES_CLIENTE = [
  'refFactura',
  'idFactura',
  'nFacturas',
  'usuarioApertura',
  'fechaVenta',
  'nit',
  'cliente',
  'referencia',
  'producto',
  'cantVenta',
  'ventaBruta',
  'descuento',
  'ventaNeta',
  'iva',
  'total',
];
const NUMERICOS = new Set([
  'idFactura',
  'nFacturas',
  'cantVenta',
  'ventaBruta',
  'descuento',
  'ventaNeta',
  'iva',
  'total',
]);
const igualCampo = (k: string, a: unknown, b: unknown) =>
  NUMERICOS.has(k) ? igual(a, b) : String(a ?? '') === String(b ?? '');
constantes = new Map();
for (const caso of casosCliente) {
  const real = dolibarr('ventascliente', 'listVentasCliente', caso.php, {});
  const nuevo = await clientes.consultar(1, caso.nuevo);
  const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
  const diferencias: unknown[] = [];
  if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
  const clave = (a: unknown, b: unknown) => `${String(a)}-${String(b)}`;
  const kReal = filasReal.map((f) => clave(f.idTercero, f.idProducto));
  const kNuevo = nuevo.filas.map((f) => clave(f.idTercero, f.idProducto));
  if (kReal.join() !== kNuevo.join()) {
    diferencias.push({ orden: { real: kReal.slice(0, 5), nuevo: kNuevo.slice(0, 5) } });
  }
  const porClave = new Map(
    nuevo.filas.map((f) => [
      clave(f.idTercero, f.idProducto),
      f as unknown as Record<string, unknown>,
    ]),
  );
  for (const fr of filasReal) {
    const fn = porClave.get(clave(fr.idTercero, fr.idProducto));
    if (!fn) continue;
    for (const k of PARES_CLIENTE) {
      if (!igualCampo(k, fr[k], fn[k])) {
        diferencias.push({
          fila: clave(fr.idTercero, fr.idProducto),
          campo: k,
          real: fr[k],
          nuevo: fn[k],
        });
      }
    }
    if (diferencias.length > 5) break;
  }
  const s = (real.summary ?? {}) as Record<string, unknown>;
  for (const k of ['ventaBruta', 'ventaNeta', 'iva', 'total'] as const) {
    if (!igual(s[k] ?? 0, nuevo.totales[k])) {
      diferencias.push({ totales: k, real: s[k], nuevo: nuevo.totales[k] });
    }
  }
  revisar(
    `Ventas por cliente: ${caso.nombre} (${nuevo.total} filas)`,
    diferencias.length === 0,
    diferencias.slice(0, 6),
  );
}
// Detalle de facturas de las 5 filas con más facturas.
{
  const r = await clientes.consultar(1, {
    cantidad: 5,
    orden: { campo: 'nFacturas', descendente: true },
    parametros: base,
  });
  for (const fila of r.filas) {
    const real = dolibarr(
      'ventascliente',
      'detalleFacturasGrilla',
      { startDate: desde, endDate: hasta, id_soc: fila.idTercero, id_prod: fila.idProducto },
      {},
    );
    const nuevo = await clientes.facturasDeFila(1, {
      idTercero: fila.idTercero,
      idProducto: fila.idProducto,
      parametros: base,
    });
    const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
    const diferencias: unknown[] = [];
    if (filasReal.length !== nuevo.length)
      diferencias.push({ facturas: [filasReal.length, nuevo.length] });
    filasReal.forEach((fr, i) => {
      const fn = nuevo[i] as unknown as Record<string, unknown> | undefined;
      if (!fn || Number(fr.idFactura) !== fn.idFactura) {
        diferencias.push({ i, real: fr.idFactura, nuevo: fn?.idFactura });
        return;
      }
      for (const k of ['cantidad', 'ventaBruta', 'descuento', 'ventaNeta', 'iva', 'total']) {
        if (!igual(fr[k], fn[k]))
          diferencias.push({ factura: fr.ref, campo: k, real: fr[k], nuevo: fn[k] });
      }
      if (String(fr.fecha) !== String(fn.fecha))
        diferencias.push({ factura: fr.ref, fecha: [fr.fecha, fn.fecha] });
    });
    const suma = nuevo.reduce((acc, f) => acc + Number(f.cantidad), 0);
    if (!igual(suma, fila.cantVenta)) diferencias.push({ sumaCantidades: [suma, fila.cantVenta] });
    revisar(
      `Ventas por cliente, facturas de la fila ${fila.idTercero}×${fila.idProducto} (${nuevo.length})`,
      diferencias.length === 0,
      diferencias.slice(0, 6),
    );
  }
}

// ── Ventas de productos por mes ───────────────────────────────────────────────────────────
{
  const [unProducto] = await filas(
    `SELECT fd.fk_product AS id FROM llx_facturedet fd JOIN llx_facture f ON f.rowid = fd.fk_facture
     WHERE f.fk_statut IN (1, 2) AND fd.fk_product > 0 GROUP BY fd.fk_product ORDER BY COUNT(*) DESC LIMIT 1`,
  );
  const baseMes = { fechaDesde: desde, fechaHasta: hasta };
  const phpBase = { startDate: desde, endDate: hasta };
  const casosMes: Array<{
    nombre: string;
    consts: Record<string, string>;
    php: Record<string, unknown>;
    nuevo: Record<string, unknown>;
    sinTotales?: boolean;
  }> = [];
  for (const fuente of ['pmp', 'ultima_factura', 'costo', 'venta']) {
    for (const iva of ['sin', 'con']) {
      for (const margen of ['utilidad', 'rentabilidad']) {
        casosMes.push({
          nombre: `costo ${fuente}, IVA ${iva}, margen ${margen}`,
          consts: {
            INFORMES_VPPM_COSTO: fuente,
            INFORMES_VPPM_COSTO_IVA: iva,
            PRECIOS_TIPO_MARGEN: margen,
          },
          php: { ...phpBase, take: 1000 },
          nuevo: { cantidad: 500, parametros: baseMes },
        });
      }
    }
  }
  const def = {};
  casosMes.push(
    {
      nombre: 'orden por rentabilidad % descendente, página 2 de 30',
      consts: def,
      php: {
        ...phpBase,
        take: 30,
        skip: 30,
        sorted: [{ name: 'rentabilidad', direction: 'descending' }],
      },
      nuevo: {
        desde: 30,
        cantidad: 30,
        orden: { campo: 'rentabilidad', descendente: true },
        parametros: baseMes,
      },
    },
    {
      nombre: 'orden por rentabilidad en pesos (modoRentabilidad monto)',
      consts: def,
      php: {
        ...phpBase,
        take: 500,
        modoRentabilidad: 'monto',
        sorted: [{ name: 'rentabilidad', direction: 'ascending' }],
      },
      nuevo: {
        cantidad: 500,
        orden: { campo: 'rentabilidad', descendente: false },
        parametros: { ...baseMes, modoRentabilidad: 'monto' },
      },
    },
    {
      nombre: 'filtro rentabilidad en pesos < 0 (monto)',
      consts: def,
      php: {
        ...phpBase,
        take: 500,
        modoRentabilidad: 'monto',
        where: [{ field: 'rentabilidad', operator: 'lessthan', value: 0 }],
      },
      nuevo: {
        cantidad: 500,
        filtros: [{ campo: 'rentabilidad', operador: 'menor', valores: [0] }],
        parametros: { ...baseMes, modoRentabilidad: 'monto' },
      },
    },
    {
      nombre: 'filtro valor total > 20000 y producto contiene "a"',
      consts: def,
      php: {
        ...phpBase,
        take: 500,
        where: [
          { field: 'valor_total', operator: 'greaterthan', value: 20000 },
          { field: 'nombre_item', operator: 'contains', value: 'a' },
        ],
      },
      nuevo: {
        cantidad: 500,
        filtros: [
          { campo: 'valorTotal', operador: 'mayor', valores: [20000] },
          { campo: 'producto', operador: 'contiene', valores: ['a'] },
        ],
        parametros: baseMes,
      },
    },
    {
      nombre: 'página más allá del final (solo el conteo: el original deja los totales en 0)',
      consts: def,
      php: { ...phpBase, take: 50, skip: 9000 },
      nuevo: { desde: 9000, cantidad: 50, parametros: baseMes },
      sinTotales: true,
    },
  );
  if (unProducto) {
    casosMes.push({
      nombre: `un producto (${Number(unProducto.id)})`,
      consts: def,
      php: { ...phpBase, take: 500, producto_id: Number(unProducto.id) },
      nuevo: { cantidad: 500, parametros: { ...baseMes, producto: Number(unProducto.id) } },
    });
  }
  if (usuarios.length) {
    casosMes.push({
      nombre: `usuarios (${usuarios.join(',')})`,
      consts: def,
      php: { ...phpBase, take: 500, idsUsers: usuarios },
      nuevo: { cantidad: 500, parametros: { ...baseMes, usuarios } },
    });
  }
  if (categorias.length) {
    casosMes.push({
      nombre: `categorías (${categorias.join(',')})`,
      consts: def,
      php: { ...phpBase, take: 500, categoria_id: categorias.join(',') },
      nuevo: { cantidad: 500, parametros: { ...baseMes, categorias } },
    });
  }
  const PARES_MES: Array<[string, string, boolean]> = [
    ['nombre_cliente', 'cliente', false],
    ['cliente_nit', 'nit', false],
    ['ref_producto', 'refProducto', false],
    ['nombre_item', 'producto', false],
    ['valor_antes_impuesto', 'valorAntesImpuesto', true],
    ['impuesto', 'impuesto', true],
    ['valor_total', 'valorTotal', true],
    ['costo', 'costo', true],
    ['costo_sin_iva', 'costoSinIva', true],
    ['rentabilidad', 'rentabilidad', true],
    ['con_descuento', 'descuentoMaximo', true],
  ];
  for (const caso of casosMes) {
    constantes = new Map(Object.entries(caso.consts));
    const real = dolibarr(
      'ventasproductospormes',
      'listVentasProductosPorMes',
      caso.php,
      caso.consts,
    );
    const nuevo = await porMes.consultar(1, caso.nuevo);
    const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
    const diferencias: unknown[] = [];
    if (Number(real.count) !== nuevo.total) diferencias.push({ conteo: [real.count, nuevo.total] });
    const clave = (a: unknown, b: unknown) => `${String(a)}-${String(b)}`;
    const kReal = filasReal.map((f) => clave(f.id_cliente, f.id_producto));
    const kNuevo = nuevo.filas.map((f) => clave(f.idCliente, f.idProducto));
    if (kReal.join() !== kNuevo.join())
      diferencias.push({ orden: { real: kReal.slice(0, 5), nuevo: kNuevo.slice(0, 5) } });
    const porClave = new Map(
      nuevo.filas.map((f) => [
        clave(f.idCliente, f.idProducto),
        f as unknown as Record<string, unknown>,
      ]),
    );
    for (const fr of filasReal) {
      const fn = porClave.get(clave(fr.id_cliente, fr.id_producto));
      if (!fn) continue;
      for (const [a, b, num] of PARES_MES) {
        const ok = num ? igual(fr[a], fn[b]) : String(fr[a] ?? '') === String(fn[b] ?? '');
        if (!ok)
          diferencias.push({
            fila: clave(fr.id_cliente, fr.id_producto),
            campo: b,
            real: fr[a],
            nuevo: fn[b],
          });
      }
      if (diferencias.length > 5) break;
    }
    if (!caso.sinTotales) {
      const s = (real.summary ?? {}) as Record<string, unknown>;
      for (const [a, b] of [
        ['valor_antes_impuesto', 'valorAntesImpuesto'],
        ['impuesto', 'impuesto'],
        ['valor_total', 'valorTotal'],
        ['costo', 'costo'],
        ['costo_sin_iva', 'costoSinIva'],
      ] as const) {
        if (!igual(s[a] ?? 0, nuevo.totales[b]))
          diferencias.push({ totales: b, real: s[a], nuevo: nuevo.totales[b] });
      }
    }
    revisar(
      `Ventas por mes: ${caso.nombre} (${nuevo.total} filas)`,
      diferencias.length === 0,
      diferencias.slice(0, 6),
    );
  }
  // Detalle por día de las 4 filas con más ventas, con dos fuentes de costo.
  for (const fuente of ['pmp', 'venta']) {
    const consts = { INFORMES_VPPM_COSTO: fuente, INFORMES_VPPM_COSTO_IVA: 'con' };
    constantes = new Map(Object.entries(consts));
    const r = await porMes.consultar(1, {
      cantidad: 4,
      orden: { campo: 'valorTotal', descendente: true },
      parametros: baseMes,
    });
    for (const fila of r.filas) {
      const real = dolibarr(
        'ventasproductospormes',
        'listDetalleDiarioVentasProductosPorMes',
        { ...phpBase, id_cliente: fila.idCliente, id_producto: fila.idProducto },
        consts,
      );
      const nuevo = await porMes.detalleDiario(1, {
        idCliente: fila.idCliente,
        idProducto: fila.idProducto,
        parametros: baseMes,
      });
      const filasReal = (real.rowData as Array<Record<string, unknown>>) ?? [];
      const diferencias: unknown[] = [];
      if (filasReal.length !== nuevo.length)
        diferencias.push({ dias: [filasReal.length, nuevo.length] });
      filasReal.forEach((fr, i) => {
        const fn = nuevo[i] as unknown as Record<string, unknown> | undefined;
        if (!fn || String(fr.fecha) !== fn.fecha) {
          diferencias.push({ i, real: fr.fecha, nuevo: fn?.fecha });
          return;
        }
        for (const [a, b] of [
          ['cantidad', 'cantidad'],
          ['valor_antes_impuesto', 'valorAntesImpuesto'],
          ['impuesto', 'impuesto'],
          ['valor_total', 'valorTotal'],
          ['costo', 'costo'],
          ['costo_sin_iva', 'costoSinIva'],
          ['rentabilidad', 'rentabilidad'],
        ]) {
          if (!igual(fr[a], fn[b]))
            diferencias.push({ dia: fr.fecha, campo: b, real: fr[a], nuevo: fn[b] });
        }
      });
      revisar(
        `Ventas por mes, días de ${fila.idCliente}×${fila.idProducto} con costo ${fuente} (${nuevo.length})`,
        diferencias.length === 0,
        diferencias.slice(0, 6),
      );
    }
  }
}

await pool.end();
console.log(
  `\n${casos - fallas}/${casos} casos iguales${fallas ? `, ${fallas} con diferencias` : ''}.`,
);
process.exit(fallas ? 1 : 0);
