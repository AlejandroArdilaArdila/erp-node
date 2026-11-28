// Prueba de carga de la venta POS DIRECTO contra la base (sin HTTP): N ventas simultáneas
// llamando sp_pos_validar_factura_pos con los mismos 50 parámetros que arma apipos
// (FacturacionService::validarFacturaPos). Ver docs/analisis-venta-pos.md.
//
//   node sql/diagnostico/carga-venta-pos.mjs /ruta/.env/de/apipos 10 25 50
//
// ⚠ ESCRIBE en la base (facturas, líneas, pagos, stock, asientos). Usar SOLO en una base de
// pruebas y con un respaldo previo. Se niega a correr si la base tiene más de 1000 facturas.
//
// Parámetros por variable de entorno (por defecto, los de la base de pruebas de mercaboy):
//   CARGA_CAJA=1 CARGA_CLIENTE=2 CARGA_USUARIO=1 CARGA_APERTURA=<ref_local de la apertura>
//   CARGA_METODO_PAGO=3 CARGA_LINEAS_MIN=5 CARGA_LINEAS_MAX=15 CARGA_PRODUCTOS=40
// Solo imprime tiempos, conteos y códigos de resultado: nunca credenciales.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// mysql2 se toma de las dependencias de erp-node.
const require = createRequire(new URL('../../package.json', import.meta.url));
const mysql = require('mysql2/promise');

const [rutaEnv, ...tamanos] = process.argv.slice(2);
if (!rutaEnv || tamanos.length === 0) {
  throw new Error('Uso: node carga-venta-pos.mjs /ruta/.env 10 25 50');
}
const env = Object.fromEntries(
  readFileSync(rutaEnv, 'utf8')
    .split('\n')
    .filter((l) => /^DB_(HOST|PORT|DATABASE|USERNAME|PASSWORD)=/.test(l))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i), l.slice(i + 1).replace(/^["']|["']$/g, '')];
    }),
);
const cfg = {
  caja: Number(process.env.CARGA_CAJA ?? 1),
  cliente: Number(process.env.CARGA_CLIENTE ?? 2),
  usuario: Number(process.env.CARGA_USUARIO ?? 1),
  apertura: process.env.CARGA_APERTURA ?? '1-27112026150630-0001',
  metodoPago: Number(process.env.CARGA_METODO_PAGO ?? 3),
  lineasMin: Number(process.env.CARGA_LINEAS_MIN ?? 5),
  lineasMax: Number(process.env.CARGA_LINEAS_MAX ?? 15),
  productos: Number(process.env.CARGA_PRODUCTOS ?? 40),
};
const maximo = Math.max(...tamanos.map(Number));
const pool = mysql.createPool({
  ...(env.DB_HOST === 'localhost'
    ? { socketPath: process.env.MYSQL_SOCKET ?? '/var/lib/mysql/mysql.sock' }
    : { host: env.DB_HOST, port: Number(env.DB_PORT || 3306) }),
  user: env.DB_USERNAME,
  password: env.DB_PASSWORD,
  database: env.DB_DATABASE,
  connectionLimit: maximo,
  dateStrings: true,
  multipleStatements: false,
});
// CARGA_AISLAMIENTO=READ-COMMITTED prueba el aislamiento que propone el ADR 0004 (por defecto,
// el del servidor). Se fija en cada conexión del pool, como lo haría apipos o erp-node.
const aislamiento = process.env.CARGA_AISLAMIENTO;
if (aislamiento) {
  pool.pool.on('connection', (conexion) => {
    conexion.query('SET SESSION transaction_isolation = ?', [aislamiento]);
  });
}
const q = async (sql, p = []) => (await pool.query(sql, p))[0];

const [{ n: facturasExistentes }] = await q(`SELECT COUNT(*) n FROM llx_facture`);
if (facturasExistentes > 1000) {
  throw new Error(`La base tiene ${facturasExistentes} facturas: no parece de pruebas. Abortado.`);
}

// Productos con stock del almacén de la caja. Pocos productos = más ventas compartiéndolos,
// como pasa con los más vendidos.
const [{ almacen }] = await q(`SELECT fk_warehouse almacen FROM llx_pos_cash WHERE rowid = ?`, [
  cfg.caja,
]);
const productos = await q(
  `SELECT p.rowid id, p.price, p.price_ttc, p.tva_tx FROM llx_product p
     JOIN llx_product_stock s ON s.fk_product = p.rowid AND s.fk_entrepot = ?
    WHERE s.reel > 1000 AND p.tosell = 1 AND p.fk_product_type = 0 AND p.price_ttc > 0
    ORDER BY p.rowid LIMIT ?`,
  [almacen, cfg.productos],
);
if (productos.length < cfg.lineasMax) throw new Error('No hay suficientes productos con stock.');

const redondear = (x) => Math.round(x * 100) / 100;

/** Una línea como la arma apipos ($lineasSp), con los campos ya calculados. */
function linea(p) {
  const cant = 1 + Math.floor(Math.random() * 3);
  const unitario = Number(p.price);
  const unitarioIva = Number(p.price_ttc);
  const totalSinIva = redondear(unitario * cant);
  const totalConIva = redondear(unitarioIva * cant);
  return {
    idProduct: p.id,
    cant,
    precio: unitarioIva,
    tva_tx: Number(p.tva_tx),
    nivelPrecio: null,
    descuento: 0,
    discount: 0,
    accion: 'guardar',
    lote: null,
    fk_plantilla: 0,
    observaciones: null,
    note: null,
    description: null,
    localtax1_tx: null,
    localtax1_type: null,
    localtax2_tx: null,
    localtax2_type: null,
    descuentoPorcentaje: 0,
    precioUnitario: unitario,
    precioUnitarioConIva: unitarioIva,
    totalSinIva,
    totalIva: redondear(totalConIva - totalSinIva),
    totalConIva,
    totalImpuestoLocal1: null,
    totalImpuestoLocal2: null,
    costoUnitario: null,
    ibua: null,
    icl: null,
    adv: null,
    icui: null,
    impuestoConsumo: null,
    otrosImpuestos: null,
    retefuente: null,
    reteica: null,
    reteiva: null,
    ventilation_retefuente: null,
    ventilation_reteica: null,
    ventilation_reteiva: null,
    tarifa_retencion_aplicada: null,
    base_retencion_aplicada: null,
    variante: null,
  };
}

function venta(etiqueta) {
  const cantidad = cfg.lineasMin + Math.floor(Math.random() * (cfg.lineasMax - cfg.lineasMin + 1));
  const elegidos = [...productos].sort(() => Math.random() - 0.5).slice(0, cantidad);
  const lineas = elegidos.map(linea);
  const total = redondear(lineas.reduce((s, l) => s + l.totalConIva, 0));
  const ahora = new Date().toISOString().slice(0, 16).replace('T', ' '); // now() de apipos (UTC)
  // Mismo orden y conversiones que $parametros en FacturacionService::validarFacturaPos.
  return [
    0,
    ahora,
    cfg.cliente,
    cfg.usuario,
    '',
    null,
    null,
    cfg.caja,
    JSON.stringify(lineas),
    JSON.stringify([{ idMetodo: cfg.metodoPago, valor: total }]),
    '1',
    etiqueta,
    Math.trunc(total),
    0,
    'normal',
    1,
    0,
    cfg.apertura,
    null,
    null,
    null,
    0,
    0,
    null,
    null,
    0,
    0,
    false,
    false,
    false,
    false,
    null,
    false,
    null,
    false,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    false,
    true,
    null,
    null,
    null,
    null,
  ];
}
const MARCADORES = Array(50).fill('?').join(', ');

async function una(etiqueta) {
  const parametros = venta(etiqueta);
  const conexion = await pool.getConnection();
  const inicio = performance.now();
  try {
    const [resultados] = await conexion.query(
      `CALL sp_pos_validar_factura_pos(${MARCADORES})`,
      parametros,
    );
    const ms = performance.now() - inicio;
    // ejecutarProcedimientoUltimoResultado: el último result set con filas.
    const conjuntos = Array.isArray(resultados) ? resultados.filter(Array.isArray) : [];
    const fila = conjuntos.filter((c) => c.length > 0).at(-1)?.[0] ?? {};
    let mensaje = '';
    try {
      // response_json es una columna JSON: mysql2 ya la entrega como objeto.
      const cuerpo =
        typeof fila.response_json === 'string'
          ? JSON.parse(fila.response_json)
          : (fila.response_json ?? {});
      // Solo el mensaje, sin el número de factura, para agrupar por causa.
      mensaje = String(cuerpo.message ?? JSON.stringify(cuerpo)).slice(0, 90);
    } catch {
      /* sin JSON */
    }
    return { ms, resultado: fila.reason ?? 'SIN_RESULTADO', mensaje };
  } catch (error) {
    return {
      ms: performance.now() - inicio,
      resultado: `ERROR_${error.errno ?? error.code}`,
      mensaje: '',
    };
  } finally {
    conexion.release();
  }
}

const percentil = (v, p) => v[Math.min(v.length - 1, Math.ceil((p / 100) * v.length) - 1)];

const [{ iso }] = await q('SELECT @@transaction_isolation iso');
console.log(`Aislamiento de las sesiones: ${iso}`);
console.log(
  `Base con ${facturasExistentes} facturas; ${productos.length} productos del almacén ${almacen}; ` +
    `${cfg.lineasMin}-${cfg.lineasMax} líneas por venta.`,
);
for (const n of tamanos.map(Number)) {
  // Calentamiento de conexiones para que el pool no sume su costo a la medición.
  await Promise.all(Array.from({ length: n }, () => q('SELECT 1')));
  const prefijo = `CARGA-${Date.now()}-${n}`;
  const inicio = performance.now();
  const r = await Promise.all(Array.from({ length: n }, (_, i) => una(`${prefijo}-${i}`)));
  const total = performance.now() - inicio;
  const tiempos = r.map((x) => x.ms).sort((a, b) => a - b);
  const porResultado = {};
  for (const x of r) {
    const clave = x.resultado === 'OK' ? 'OK' : `${x.resultado} ${x.mensaje}`.trim();
    porResultado[clave] = (porResultado[clave] ?? 0) + 1;
  }
  const [num] = await q(
    `SELECT COUNT(*) facturas, COUNT(DISTINCT f.ref) refs_distintas, SUM(f.ref LIKE '(PROV%') provisionales
       FROM llx_facture f JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid
      WHERE fe.ref_local LIKE CONCAT(?, '-%')`,
    [prefijo],
  );
  console.log(`\n== ${n} ventas simultáneas (total ${total.toFixed(0)} ms)`);
  console.log(
    `   p50 ${percentil(tiempos, 50).toFixed(0)} ms · p95 ${percentil(tiempos, 95).toFixed(0)} ms · ` +
      `máx ${tiempos.at(-1).toFixed(0)} ms`,
  );
  console.log('   resultados:', porResultado);
  console.log('   en la base:', num);
}
await pool.end();
