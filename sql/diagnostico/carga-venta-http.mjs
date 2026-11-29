#!/usr/bin/env node
/**
 * Prueba de carga de la venta POS por HTTP (erp-node o apipos): N ventas a la vez.
 * Usar SOLO contra una base de pruebas: crea facturas reales.
 *
 *   DOLAPIKEY=… node sql/diagnostico/carga-venta-http.mjs \
 *     http://127.0.0.1:3100/api plantilla.json 10 25 50
 *
 * plantilla.json es el cuerpo de una venta del POS (customerId, employeeId, cashId,
 * tipo_fac, fk_caja_local…). Opcionalmente trae `cargaProductos`
 * ([{ idProduct, precioSinIva, precioConIva, tva_tx }]) y `cargaLineas` ([mín, máx]):
 * entonces cada venta lleva de mín a máx líneas elegidas al azar de esos productos
 * (pocos productos = más ventas compartiéndolos, el peor caso de los deadlocks) y
 * un único pago por el total con `cargaMetodoPago`. Si no, se envía `lines` y
 * `metodoPago` de la plantilla tal cual. A cada venta se le pone un refLocal distinto.
 *
 * Imprime, por cada tanda, cuántas salieron bien, la latencia p50/p95 y los
 * errores agrupados.
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const [base, plantillaRuta, ...tandas] = process.argv.slice(2);
const apiKey = process.env.DOLAPIKEY;
if (!base || !plantillaRuta || !apiKey) {
  console.error('Uso: DOLAPIKEY=… node carga-venta-http.mjs <url-base> <plantilla.json> [n …]');
  process.exit(1);
}
const {
  cargaProductos,
  cargaLineas = [5, 15],
  cargaMetodoPago,
  ...plantilla
} = JSON.parse(readFileSync(plantillaRuta, 'utf8'));
const redondear = (x) => Math.round(x * 100) / 100;

/** Una línea ya calculada, como la manda el POS (lineasCalculadas). */
function linea(p) {
  const cant = 1 + Math.floor(Math.random() * 3);
  const totalSinIva = redondear(p.precioSinIva * cant);
  const totalConIva = redondear(p.precioConIva * cant);
  return {
    idProduct: p.idProduct,
    cant,
    precio: p.precioConIva,
    tva_tx: p.tva_tx,
    lote: null,
    precioUnitario: p.precioSinIva,
    precioUnitarioConIva: p.precioConIva,
    totalSinIva,
    totalIva: redondear(totalConIva - totalSinIva),
    totalConIva,
  };
}

function venta(refLocal) {
  if (!cargaProductos) return { ...plantilla, refLocal };
  const [minimo, maximo] = cargaLineas;
  const cantidad = minimo + Math.floor(Math.random() * (maximo - minimo + 1));
  const lines = [...cargaProductos]
    .sort(() => Math.random() - 0.5)
    .slice(0, cantidad)
    .map(linea);
  const total = redondear(lines.reduce((s, l) => s + l.totalConIva, 0));
  return {
    ...plantilla,
    refLocal,
    lines,
    metodoPago: [{ idMetodo: cargaMetodoPago, valor: total }],
    efectivo: total,
    regreso: 0,
  };
}

const prefijo = `CARGA-HTTP-${Date.now()}`;
for (const tanda of tandas.length > 0 ? tandas : ['10']) {
  const cantidad = Number(tanda);
  const inicioTanda = performance.now();
  const resultados = await Promise.all(
    Array.from({ length: cantidad }, async (_, i) => {
      const inicio = performance.now();
      try {
        const res = await fetch(`${base}/api.php/integrospos/pos/ticket/payment`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', DOLAPIKEY: apiKey },
          body: JSON.stringify(venta(`${prefijo}-${cantidad}-${i}`)),
        });
        return { status: res.status, ms: performance.now() - inicio, cuerpo: await res.text() };
      } catch (error) {
        return { status: 0, ms: performance.now() - inicio, cuerpo: String(error) };
      }
    }),
  );
  const tiempos = resultados.map((r) => r.ms).sort((a, b) => a - b);
  const percentil = (p) =>
    tiempos[Math.min(tiempos.length - 1, Math.floor((p / 100) * tiempos.length))];
  const fallas = resultados.filter((r) => r.status !== 200);
  console.log(
    `${cantidad} a la vez: ${cantidad - fallas.length} OK · p50 ${percentil(50).toFixed(0)} ms` +
      ` · p95 ${percentil(95).toFixed(0)} ms · total ${(performance.now() - inicioTanda).toFixed(0)} ms`,
  );
  const agrupadas = new Map();
  for (const f of fallas) {
    const clave = `${f.status}: ${f.cuerpo.slice(0, 160)}`;
    agrupadas.set(clave, (agrupadas.get(clave) ?? 0) + 1);
  }
  for (const [clave, n] of agrupadas) console.log(`  ${n} × ${clave}`);
}
