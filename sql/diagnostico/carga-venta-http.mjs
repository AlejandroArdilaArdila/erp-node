#!/usr/bin/env node
/**
 * Prueba de carga de la venta POS por HTTP (erp-node o apipos), N ventas a la vez.
 * Usar SOLO contra una base de pruebas: crea facturas reales.
 *
 *   DOLAPIKEY=… node sql/diagnostico/carga-venta-http.mjs \
 *     http://127.0.0.1:3100/api venta-plantilla.json 50
 *
 * venta-plantilla.json es el cuerpo de una venta real del POS (customerId,
 * employeeId, cashId, tipo_fac, lines, metodoPago…). A cada venta se le pone un
 * refLocal distinto. Imprime cuántas salieron bien, los status de las que no y
 * la latencia p50/p95.
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const [base, plantillaRuta, cantidadTexto = '10'] = process.argv.slice(2);
const apiKey = process.env.DOLAPIKEY;
if (!base || !plantillaRuta || !apiKey) {
  console.error(
    'Uso: DOLAPIKEY=… node carga-venta-http.mjs <url-base> <plantilla.json> [cantidad]',
  );
  process.exit(1);
}
const plantilla = JSON.parse(readFileSync(plantillaRuta, 'utf8'));
const cantidad = Number(cantidadTexto);
const prefijo = `CARGA-${Date.now()}`;

const resultados = await Promise.all(
  Array.from({ length: cantidad }, async (_, i) => {
    const inicio = performance.now();
    const res = await fetch(`${base}/api.php/integrospos/pos/ticket/payment`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', DOLAPIKEY: apiKey },
      body: JSON.stringify({ ...plantilla, refLocal: `${prefijo}-${i}` }),
    });
    const cuerpo = await res.text();
    return { status: res.status, ms: performance.now() - inicio, cuerpo };
  }),
);

const tiempos = resultados.map((r) => r.ms).sort((a, b) => a - b);
const percentil = (p) =>
  tiempos[Math.min(tiempos.length - 1, Math.floor((p / 100) * tiempos.length))];
const fallas = resultados.filter((r) => r.status !== 200);
console.log(`${cantidad - fallas.length} de ${cantidad} OK`);
console.log(`p50 ${percentil(50).toFixed(0)} ms · p95 ${percentil(95).toFixed(0)} ms`);
for (const f of fallas.slice(0, 10)) console.log(`  ${f.status}: ${f.cuerpo.slice(0, 200)}`);
