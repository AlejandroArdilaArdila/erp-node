/**
 * Respuestas de erp-node (HTTP, instancia de prueba apuntando a la copia) para
 * los mismos casos de comparar-proveedores-apipos.php.
 *
 *   npx tsx sql/diagnostico/comparar-proveedores-erp.mts http://127.0.0.1:3199 casos.json
 */
import { readFileSync } from 'node:fs';

const [base, archivo] = process.argv.slice(2);
const casos = JSON.parse(readFileSync(archivo, 'utf8')) as {
  metodo: string;
  ruta: string;
  clave?: string;
  cuerpo?: unknown;
}[];
const salida = [];
for (const c of casos) {
  const r = await fetch(base + c.ruta, {
    method: c.metodo,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(c.clave !== undefined ? { DOLAPIKEY: c.clave } : {}),
    },
    body: c.cuerpo !== undefined ? JSON.stringify(c.cuerpo) : undefined,
  });
  const tipo = r.headers.get('content-type') ?? '';
  const pdf = tipo.startsWith('application/pdf');
  const bytes = Buffer.from(await r.arrayBuffer());
  let cuerpo: unknown = pdf ? bytes.length > 500 : JSON.parse(bytes.toString('utf8') || 'null');
  if (cuerpo && typeof cuerpo === 'object' && 'requestId' in cuerpo) {
    const { requestId: _r, ...resto } = cuerpo as Record<string, unknown>;
    cuerpo = resto;
  }
  salida.push({ status: r.status, pdf, disposicion: r.headers.get('content-disposition'), cuerpo });
}
console.log(JSON.stringify(salida));
